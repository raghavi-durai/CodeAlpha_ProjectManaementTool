'use strict';

const { db } = require('./db');
const { sendToUser } = require('./ws');

function createNotification({ userId, actorId, projectId = null, taskId = null, type, message }) {
  // Don't notify the actor about their own actions
  if (!userId || (actorId && Number(userId) === Number(actorId))) {
    return null;
  }

  const result = db
    .prepare(
      `INSERT INTO notifications (user_id, actor_id, project_id, task_id, type, message)
       VALUES (?, ?, ?, ?, ?, ?)`
    )
    .run(userId, actorId || null, projectId, taskId, type, message);

  const notification = db
    .prepare(
      `SELECT n.*, u.name AS actor_name, u.avatar_color AS actor_color,
              p.name AS project_name, t.title AS task_title
       FROM notifications n
       LEFT JOIN users u ON u.id = n.actor_id
       LEFT JOIN projects p ON p.id = n.project_id
       LEFT JOIN tasks t ON t.id = n.task_id
       WHERE n.id = ?`
    )
    .get(Number(result.lastInsertRowid));

  sendToUser(userId, { type: 'notification', notification });
  return notification;
}

module.exports = { createNotification };
