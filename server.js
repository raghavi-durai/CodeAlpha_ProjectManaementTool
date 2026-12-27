'use strict';

const http = require('node:http');
const fs = require('node:fs');
const path = require('node:path');

const { PORT, PUBLIC_DIR } = require('./src/config');
const { getPublicUser } = require('./src/db');
const { verifyToken, extractToken } = require('./src/auth');
const { HttpError, sendJson } = require('./src/http');
const { attachWebSocketServer } = require('./src/ws');
const { seedIfEmpty } = require('./src/seed');

const authRoutes = require('./src/routes/auth');
const projectRoutes = require('./src/routes/projects');
const taskRoutes = require('./src/routes/tasks');
const commentRoutes = require('./src/routes/comments');
const notifRoutes = require('./src/routes/notifications');

// Populate demo data on first run
seedIfEmpty();

const MIME_TYPES = {
  '.html': 'text/html; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.js': 'application/javascript; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.ico': 'image/x-icon',
};

const routes = [
  // Auth
  { method: 'POST', pattern: /^\/api\/auth\/register$/, handler: authRoutes.register, public: true },
  { method: 'POST', pattern: /^\/api\/auth\/login$/, handler: authRoutes.login, public: true },
  { method: 'GET', pattern: /^\/api\/auth\/me$/, handler: authRoutes.me },
  { method: 'GET', pattern: /^\/api\/users$/, handler: authRoutes.listUsers },

  // Projects
  { method: 'GET', pattern: /^\/api\/projects$/, handler: projectRoutes.listProjects },
  { method: 'POST', pattern: /^\/api\/projects$/, handler: projectRoutes.createProject },
  { method: 'GET', pattern: /^\/api\/projects\/(?<id>\d+)$/, handler: projectRoutes.getProject },
  { method: 'PATCH', pattern: /^\/api\/projects\/(?<id>\d+)$/, handler: projectRoutes.updateProject },
  { method: 'DELETE', pattern: /^\/api\/projects\/(?<id>\d+)$/, handler: projectRoutes.deleteProject },

  // Members
  { method: 'POST', pattern: /^\/api\/projects\/(?<id>\d+)\/members$/, handler: projectRoutes.addMember },
  {
    method: 'DELETE',
    pattern: /^\/api\/projects\/(?<id>\d+)\/members\/(?<userId>\d+)$/,
    handler: projectRoutes.removeMember,
  },

  // Lists (columns)
  { method: 'POST', pattern: /^\/api\/projects\/(?<id>\d+)\/lists$/, handler: projectRoutes.createList },
  {
    method: 'DELETE',
    pattern: /^\/api\/projects\/(?<id>\d+)\/lists\/(?<listId>\d+)$/,
    handler: projectRoutes.deleteList,
  },

  // Tasks
  { method: 'POST', pattern: /^\/api\/projects\/(?<id>\d+)\/tasks$/, handler: taskRoutes.createTask },
  { method: 'GET', pattern: /^\/api\/tasks\/(?<id>\d+)$/, handler: taskRoutes.getTask },
  { method: 'PATCH', pattern: /^\/api\/tasks\/(?<id>\d+)$/, handler: taskRoutes.updateTask },
  { method: 'POST', pattern: /^\/api\/tasks\/(?<id>\d+)\/move$/, handler: taskRoutes.moveTask },
  { method: 'DELETE', pattern: /^\/api\/tasks\/(?<id>\d+)$/, handler: taskRoutes.deleteTask },

  // Comments
  { method: 'GET', pattern: /^\/api\/tasks\/(?<id>\d+)\/comments$/, handler: commentRoutes.listComments },
  { method: 'POST', pattern: /^\/api\/tasks\/(?<id>\d+)\/comments$/, handler: commentRoutes.addComment },
  { method: 'DELETE', pattern: /^\/api\/comments\/(?<id>\d+)$/, handler: commentRoutes.deleteComment },

  // Notifications
  { method: 'GET', pattern: /^\/api\/notifications$/, handler: notifRoutes.listNotifications },
  { method: 'POST', pattern: /^\/api\/notifications\/read-all$/, handler: notifRoutes.markAllRead },
  { method: 'POST', pattern: /^\/api\/notifications\/(?<id>\d+)\/read$/, handler: notifRoutes.markRead },
];

function serveStatic(req, res, pathname) {
  const safePath = pathname === '/' ? '/index.html' : pathname;
  const fullPath = path.normalize(path.join(PUBLIC_DIR, safePath));
  if (!fullPath.startsWith(PUBLIC_DIR)) {
    res.writeHead(403);
    return res.end('Forbidden');
  }

  let target = fullPath;
  if (!fs.existsSync(target) || fs.statSync(target).isDirectory()) {
    // SPA fallback for non-API routes
    if (!path.extname(pathname)) {
      target = path.join(PUBLIC_DIR, 'index.html');
    } else {
      res.writeHead(404);
      return res.end('Not found');
    }
  }

  const ext = path.extname(target).toLowerCase();
  const contentType = MIME_TYPES[ext] || 'application/octet-stream';
  res.writeHead(200, { 'Content-Type': contentType, 'Cache-Control': 'no-cache' });
  fs.createReadStream(target).pipe(res);
}

const server = http.createServer(async (req, res) => {
  const url = new URL(req.url, `http://${req.headers.host || 'localhost'}`);
  const pathname = url.pathname;

  if (pathname.startsWith('/api/')) {
    try {
      const route = routes.find((r) => r.method === req.method && r.pattern.test(pathname));
      if (!route) {
        return sendJson(res, 404, { error: 'API endpoint not found' });
      }
      const match = route.pattern.exec(pathname);
      const ctx = { params: match.groups || {}, user: null };

      if (!route.public) {
        const token = extractToken(req);
        const payload = verifyToken(token);
        if (!payload || !payload.sub) {
          return sendJson(res, 401, { error: 'Authentication required' });
        }
        const user = getPublicUser(Number(payload.sub));
        if (!user) {
          return sendJson(res, 401, { error: 'Account no longer exists' });
        }
        ctx.user = user;
      }

      await route.handler(req, res, ctx);
    } catch (err) {
      if (err instanceof HttpError) {
        return sendJson(res, err.status, { error: err.message });
      }
      console.error('Unhandled API error:', err);
      return sendJson(res, 500, { error: 'Internal server error' });
    }
    return;
  }

  serveStatic(req, res, pathname);
});

attachWebSocketServer(server);

server.listen(PORT, () => {
  console.log(`TaskFlow server running at http://localhost:${PORT}`);
});
