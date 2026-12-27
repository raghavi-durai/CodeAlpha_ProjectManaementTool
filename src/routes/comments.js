'use strict';

const { db, isProjectMember } = require('../db');
const { HttpError, readJson, sendJson } = require('../http');
const { createNotification } = require('../notify');
const { broadcastToProject } = require('../ws');

async function listComments(req, res, ctx) {
  const taskId = Number(ctx.params.id);
  const task = db.prepare('SELECT id, project_id FROM tasks WHERE id = ?').get(taskId);
  if (!task || !isProjectMember(task.project_id, ctx.user.id)) {
    throw new HttpError(404, 'Task not found');
  }

  const comments = db
    .prepare(
      `SELECT cm.*, u.name AS user_name, u.email AS user_email, u.avatar_color AS user_color
       FROM comments cm
       JOIN users u ON u.id = cm.user_id
       WHERE cm.task_id = ?
       ORDER BY cm.created_at ASC, cm.id ASC`
    )
    .all(taskId);

  sendJson(res, 200, { comments });
}

async function addComment(req, res, ctx) {
  const taskId = Number(ctx.params.id);
  const task = db
    .prepare('SELECT id, project_id, title, assignee_id, creator_id FROM tasks WHERE id = ?')
    .get(taskId);
  if (!task || !isProjectMember(task.project_id, ctx.user.id)) {
    throw new HttpError(404, 'Task not found');
  }

  const body = await readJson(req);
  const text = String(body.body || '').trim();
  if (!text) throw new HttpError(400, 'Comment cannot be empty');
  if (text.length > 2000) throw new HttpError(400, 'Comment must be under 2000 characters');

  const result = db
    .prepare('INSERT INTO comments (task_id, user_id, body) VALUES (?, ?, ?)')
    .run(taskId, ctx.user.id, text);

  const comment = db
    .prepare(
      `SELECT cm.*, u.name AS user_name, u.email AS user_email, u.avatar_color AS user_color
       FROM comments cm
       JOIN users u ON u.id = cm.user_id
       WHERE cm.id = ?`
    )
    .get(Number(result.lastInsertRowid));

  // Notify assignee and creator (deduped)
  const recipients = new Set();
  if (task.assignee_id) recipients.add(task.assignee_id);
  if (task.creator_id) recipients.add(task.creator_id);
  // Also notify previous commenters on this task
  const commenters = db
    .prepare('SELECT DISTINCT user_id FROM comments WHERE task_id = ?')
    .all(taskId);
  for (const c of commenters) recipients.add(c.user_id);

  recipients.delete(ctx.user.id);
  for (const uid of recipients) {
    createNotification({
      userId: uid,
      actorId: ctx.user.id,
      projectId: task.project_id,
      taskId: task.id,
      type: 'comment_added',
      message: `${ctx.user.name} commented on "${task.title}"`,
    });
  }

  broadcastToProject(task.project_id, {
    type: 'comment_added',
    projectId: task.project_id,
    taskId: task.id,
    comment,
  });

  sendJson(res, 201, { comment });
}

async function deleteComment(req, res, ctx) {
  const commentId = Number(ctx.params.id);
  const existing = db
    .prepare(
      `SELECT cm.id, cm.user_id, cm.task_id, t.project_id
       FROM comments cm
       JOIN tasks t ON t.id = cm.task_id
       WHERE cm.id = ?`
    )
    .get(commentId);

  if (!existing || !isProjectMember(existing.project_id, ctx.user.id)) {
    throw new HttpError(404, 'Comment not found');
  }
  if (existing.user_id !== ctx.user.id) {
    throw new HttpError(403, 'You can only delete your own comments');
  }

  db.prepare('DELETE FROM comments WHERE id = ?').run(commentId);
  broadcastToProject(existing.project_id, {
    type: 'comment_deleted',
    projectId: existing.project_id,
    taskId: existing.task_id,
    commentId,
  });
  sendJson(res, 200, { ok: true });
}

module.exports = { listComments, addComment, deleteComment };
