'use strict';

const crypto = require('node:crypto');
const { verifyToken } = require('./auth');
const { isProjectMember, getProjectMemberIds } = require('./db');

const WS_MAGIC = '258EAFA5-E914-47DA-95CA-C5AB0DC85B11';

// Map<userId, Set<Client>>
const userClients = new Map();
// Map<projectId, Set<Client>>
const projectClients = new Map();

function encodeFrame(text, opcode = 0x01) {
  const payload = Buffer.from(text, 'utf8');
  const len = payload.length;
  let header;
  if (len < 126) {
    header = Buffer.alloc(2);
    header[0] = 0x80 | opcode;
    header[1] = len;
  } else if (len < 65536) {
    header = Buffer.alloc(4);
    header[0] = 0x80 | opcode;
    header[1] = 126;
    header.writeUInt16BE(len, 2);
  } else {
    header = Buffer.alloc(10);
    header[0] = 0x80 | opcode;
    header[1] = 127;
    header.writeBigUInt64BE(BigInt(len), 2);
  }
  return Buffer.concat([header, payload]);
}

function sendFrame(client, payloadObj) {
  if (!client || client.closed || !client.socket.writable) return;
  try {
    const frame = encodeFrame(JSON.stringify(payloadObj), 0x01);
    client.socket.write(frame);
  } catch {
    cleanupClient(client);
  }
}

function removeFromMapSet(map, key, client) {
  const set = map.get(key);
  if (!set) return;
  set.delete(client);
  if (set.size === 0) map.delete(key);
}

function cleanupClient(client) {
  if (client.closed) return;
  client.closed = true;
  removeFromMapSet(userClients, client.userId, client);
  if (client.projectId != null) {
    removeFromMapSet(projectClients, client.projectId, client);
    client.projectId = null;
  }
  try {
    client.socket.destroy();
  } catch {
    // ignore
  }
}

function handleClientMessage(client, rawText) {
  let msg;
  try {
    msg = JSON.parse(rawText);
  } catch {
    return;
  }

  if (msg.type === 'subscribe_project') {
    const projectId = Number(msg.projectId);
    if (!Number.isInteger(projectId) || projectId <= 0) return;
    if (!isProjectMember(projectId, client.userId)) return;

    if (client.projectId != null) {
      removeFromMapSet(projectClients, client.projectId, client);
    }
    client.projectId = projectId;
    if (!projectClients.has(projectId)) projectClients.set(projectId, new Set());
    projectClients.get(projectId).add(client);
    sendFrame(client, { type: 'subscribed', projectId });
  } else if (msg.type === 'unsubscribe_project') {
    if (client.projectId != null) {
      removeFromMapSet(projectClients, client.projectId, client);
      client.projectId = null;
    }
  } else if (msg.type === 'ping') {
    sendFrame(client, { type: 'pong', ts: Date.now() });
  }
}

function parseFrames(client, chunk) {
  client.buffer = Buffer.concat([client.buffer, chunk]);

  while (client.buffer.length >= 2) {
    const b0 = client.buffer[0];
    const b1 = client.buffer[1];
    const fin = (b0 & 0x80) !== 0;
    const opcode = b0 & 0x0f;
    const masked = (b1 & 0x80) !== 0;
    let payloadLen = b1 & 0x7f;
    let offset = 2;

    if (payloadLen === 126) {
      if (client.buffer.length < 4) return;
      payloadLen = client.buffer.readUInt16BE(2);
      offset = 4;
    } else if (payloadLen === 127) {
      if (client.buffer.length < 10) return;
      const bigLen = client.buffer.readBigUInt64BE(2);
      if (bigLen > 1024n * 1024n) {
        cleanupClient(client);
        return;
      }
      payloadLen = Number(bigLen);
      offset = 10;
    }

    const maskLen = masked ? 4 : 0;
    const frameTotalLen = offset + maskLen + payloadLen;
    if (client.buffer.length < frameTotalLen) return;

    let payload = client.buffer.subarray(offset + maskLen, frameTotalLen);
    if (masked) {
      const mask = client.buffer.subarray(offset, offset + 4);
      const unmasked = Buffer.alloc(payloadLen);
      for (let i = 0; i < payloadLen; i++) {
        unmasked[i] = payload[i] ^ mask[i & 3];
      }
      payload = unmasked;
    }

    client.buffer = client.buffer.subarray(frameTotalLen);

    if (opcode === 0x08) {
      // Close frame
      try {
        if (client.socket.writable) {
          client.socket.write(Buffer.from([0x88, 0x00]));
        }
      } catch {
        // ignore
      }
      cleanupClient(client);
      return;
    } else if (opcode === 0x09) {
      // Ping -> respond with Pong
      try {
        if (client.socket.writable) {
          const pong = Buffer.concat([Buffer.from([0x8a, payload.length]), payload]);
          client.socket.write(pong);
        }
      } catch {
        // ignore
      }
    } else if (opcode === 0x01 || opcode === 0x00) {
      // Text or continuation frame
      client.fragments.push(payload);
      if (fin) {
        const full = Buffer.concat(client.fragments).toString('utf8');
        client.fragments = [];
        handleClientMessage(client, full);
      }
    }
  }
}

function attachWebSocketServer(server) {
  server.on('upgrade', (req, socket) => {
    const url = new URL(req.url, `http://${req.headers.host || 'localhost'}`);
    if (url.pathname !== '/ws') {
      socket.write('HTTP/1.1 404 Not Found\r\n\r\n');
      socket.destroy();
      return;
    }

    const token = url.searchParams.get('token');
    const payload = verifyToken(token);
    if (!payload || !payload.sub) {
      socket.write('HTTP/1.1 401 Unauthorized\r\n\r\n');
      socket.destroy();
      return;
    }

    const key = req.headers['sec-websocket-key'];
    if (!key) {
      socket.write('HTTP/1.1 400 Bad Request\r\n\r\n');
      socket.destroy();
      return;
    }

    const accept = crypto
      .createHash('sha1')
      .update(key + WS_MAGIC)
      .digest('base64');

    const headers = [
      'HTTP/1.1 101 Switching Protocols',
      'Upgrade: websocket',
      'Connection: Upgrade',
      `Sec-WebSocket-Accept: ${accept}`,
      '\r\n',
    ];
    socket.write(headers.join('\r\n'));

    const client = {
      userId: Number(payload.sub),
      projectId: null,
      socket,
      buffer: Buffer.alloc(0),
      fragments: [],
      closed: false,
    };

    if (!userClients.has(client.userId)) userClients.set(client.userId, new Set());
    userClients.get(client.userId).add(client);

    socket.on('data', (chunk) => parseFrames(client, chunk));
    socket.on('close', () => cleanupClient(client));
    socket.on('error', () => cleanupClient(client));

    sendFrame(client, { type: 'connected', userId: client.userId });
  });

  // Periodic keepalive ping every 30s
  const interval = setInterval(() => {
    for (const set of userClients.values()) {
      for (const client of set) {
        if (!client.closed && client.socket.writable) {
          try {
            client.socket.write(Buffer.from([0x89, 0x00]));
          } catch {
            cleanupClient(client);
          }
        }
      }
    }
  }, 30000);
  interval.unref();
}

function broadcastToProject(projectId, event, excludeUserId = null) {
  const pid = Number(projectId);
  const set = projectClients.get(pid);
  if (set) {
    for (const client of set) {
      if (excludeUserId != null && client.userId === Number(excludeUserId)) continue;
      sendFrame(client, event);
    }
  }
}

function broadcastToProjectMembers(projectId, event) {
  const memberIds = getProjectMemberIds(Number(projectId));
  for (const uid of memberIds) {
    sendToUser(uid, event);
  }
}

function sendToUser(userId, event) {
  const set = userClients.get(Number(userId));
  if (!set) return;
  for (const client of set) {
    sendFrame(client, event);
  }
}

module.exports = {
  attachWebSocketServer,
  broadcastToProject,
  broadcastToProjectMembers,
  sendToUser,
};
