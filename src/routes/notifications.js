'use strict';

const { db } = require('../db');
const { HttpError, sendJson } = require('../http');

async function listNotifications(req, res, ctx) {
  const notifications = db
    .prepare(
      `SELECT n.*, u.name AS actor_name, u.avatar_color AS actor_color,
              p.name AS project_name, t.title AS task_title
       FROM notifications n
       LEFT JOIN users u ON u.id = n.actor_id
       LEFT JOIN projects p ON p.id = n.project_id
       LEFT JOIN tasks t ON t.id = n.task_id
       WHERE n.user_id = ?
       ORDER BY n.created_at DESC, n.id DESC
       LIMIT 40`
    )
    .all(ctx.user.id);

  const unreadRow = db
    .prepare('SELECT COUNT(*) AS cnt FROM notifications WHERE user_id = ? AND is_read = 0')
    .get(ctx.user.id);

  sendJson(res, 200, { notifications, unreadCount: unreadRow.cnt });
}

async function markRead(req, res, ctx) {
  const id = Number(ctx.params.id);
  const existing = db
    .prepare('SELECT id FROM notifications WHERE id = ? AND user_id = ?')
    .get(id, ctx.user.id);
  if (!existing) throw new HttpError(404, 'Notification not found');

  db.prepare('UPDATE notifications SET is_read = 1 WHERE id = ?').run(id);
  const unreadRow = db
    .prepare('SELECT COUNT(*) AS cnt FROM notifications WHERE user_id = ? AND is_read = 0')
    .get(ctx.user.id);
  sendJson(res, 200, { ok: true, unreadCount: unreadRow.cnt });
}

async function markAllRead(req, res, ctx) {
  db.prepare('UPDATE notifications SET is_read = 1 WHERE user_id = ? AND is_read = 0').run(ctx.user.id);
  sendJson(res, 200, { ok: true, unreadCount: 0 });
}

module.exports = { listNotifications, markRead, markAllRead };
