'use strict';

const { db, isProjectMember } = require('../db');
const { HttpError, readJson, sendJson } = require('../http');
const { createNotification } = require('../notify');
const { broadcastToProject } = require('../ws');

const VALID_PRIORITIES = ['low', 'medium', 'high', 'urgent'];

function getTaskById(taskId) {
  return db
    .prepare(
      `SELECT t.*,
              u.name AS assignee_name, u.email AS assignee_email, u.avatar_color AS assignee_color,
              c.name AS creator_name,
              (SELECT COUNT(*) FROM comments cm WHERE cm.task_id = t.id) AS comment_count
       FROM tasks t
       LEFT JOIN users u ON u.id = t.assignee_id
       LEFT JOIN users c ON c.id = t.creator_id
       WHERE t.id = ?`
    )
    .get(taskId);
}

async function createTask(req, res, ctx) {
  const projectId = Number(ctx.params.id);
  if (!isProjectMember(projectId, ctx.user.id)) {
    throw new HttpError(404, 'Project not found or access denied');
  }

  const body = await readJson(req);
  const title = String(body.title || '').trim();
  const description = String(body.description || '').trim();
  const priority = VALID_PRIORITIES.includes(body.priority) ? body.priority : 'medium';
  const dueDate = body.due_date ? String(body.due_date).trim() : null;
  const listId = Number(body.list_id);
  let assigneeId = body.assignee_id ? Number(body.assignee_id) : null;

  if (!title) throw new HttpError(400, 'Task title is required');
  if (title.length > 140) throw new HttpError(400, 'Task title must be under 140 characters');

  const list = db
    .prepare('SELECT id, title FROM lists WHERE id = ? AND project_id = ?')
    .get(listId, projectId);
  if (!list) throw new HttpError(400, 'Invalid column selected');

  if (assigneeId && !isProjectMember(projectId, assigneeId)) {
    throw new HttpError(400, 'Assignee must be a member of this project');
  }

  const maxRow = db
    .prepare('SELECT COALESCE(MAX(position), -1) AS max_pos FROM tasks WHERE list_id = ?')
    .get(listId);

  const result = db
    .prepare(
      `INSERT INTO tasks (project_id, list_id, title, description, priority, due_date, assignee_id, creator_id, position)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`
    )
    .run(projectId, listId, title, description, priority, dueDate || null, assigneeId, ctx.user.id, maxRow.max_pos + 1);

  const task = getTaskById(Number(result.lastInsertRowid));

  if (assigneeId) {
    createNotification({
      userId: assigneeId,
      actorId: ctx.user.id,
      projectId,
      taskId: task.id,
      type: 'task_assigned',
      message: `${ctx.user.name} assigned you "${task.title}"`,
    });
  }

  broadcastToProject(projectId, { type: 'task_created', projectId, task });
  sendJson(res, 201, { task });
}

async function getTask(req, res, ctx) {
  const taskId = Number(ctx.params.id);
  const task = getTaskById(taskId);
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
  sendJson(res, 200, { task, comments });
}

async function updateTask(req, res, ctx) {
  const taskId = Number(ctx.params.id);
  const existing = db.prepare('SELECT * FROM tasks WHERE id = ?').get(taskId);
  if (!existing || !isProjectMember(existing.project_id, ctx.user.id)) {
    throw new HttpError(404, 'Task not found');
  }

  const body = await readJson(req);
  const title = body.title !== undefined ? String(body.title).trim() : existing.title;
  const description =
    body.description !== undefined ? String(body.description).trim() : existing.description;
  const priority =
    body.priority !== undefined && VALID_PRIORITIES.includes(body.priority)
      ? body.priority
      : existing.priority;
  const dueDate =
    body.due_date !== undefined ? (body.due_date ? String(body.due_date).trim() : null) : existing.due_date;
  const listId = body.list_id !== undefined ? Number(body.list_id) : existing.list_id;
  const assigneeId =
    body.assignee_id !== undefined
      ? body.assignee_id
        ? Number(body.assignee_id)
        : null
      : existing.assignee_id;

  if (!title) throw new HttpError(400, 'Task title cannot be empty');

  if (listId !== existing.list_id) {
    const validList = db
      .prepare('SELECT id FROM lists WHERE id = ? AND project_id = ?')
      .get(listId, existing.project_id);
    if (!validList) throw new HttpError(400, 'Invalid column selected');
  }

  if (assigneeId && !isProjectMember(existing.project_id, assigneeId)) {
    throw new HttpError(400, 'Assignee must be a member of this project');
  }

  db.prepare(
    `UPDATE tasks
     SET title = ?, description = ?, priority = ?, due_date = ?, list_id = ?, assignee_id = ?,
         updated_at = datetime('now')
     WHERE id = ?`
  ).run(title, description, priority, dueDate, listId, assigneeId, taskId);

  const task = getTaskById(taskId);

  if (assigneeId && assigneeId !== existing.assignee_id) {
    createNotification({
      userId: assigneeId,
      actorId: ctx.user.id,
      projectId: existing.project_id,
      taskId: task.id,
      type: 'task_assigned',
      message: `${ctx.user.name} assigned you "${task.title}"`,
    });
  } else if (listId !== existing.list_id && task.assignee_id && task.assignee_id !== ctx.user.id) {
    const listRow = db.prepare('SELECT title FROM lists WHERE id = ?').get(listId);
    createNotification({
      userId: task.assignee_id,
      actorId: ctx.user.id,
      projectId: existing.project_id,
      taskId: task.id,
      type: 'task_moved',
      message: `${ctx.user.name} moved "${task.title}" to ${listRow ? listRow.title : 'another column'}`,
    });
  }

  broadcastToProject(existing.project_id, {
    type: 'task_updated',
    projectId: existing.project_id,
    task,
  });
  sendJson(res, 200, { task });
}

async function moveTask(req, res, ctx) {
  const taskId = Number(ctx.params.id);
  const existing = db.prepare('SELECT * FROM tasks WHERE id = ?').get(taskId);
  if (!existing || !isProjectMember(existing.project_id, ctx.user.id)) {
    throw new HttpError(404, 'Task not found');
  }

  const body = await readJson(req);
  const targetListId = Number(body.list_id);
  const targetPosition = Math.max(0, Number(body.position) || 0);

  const targetList = db
    .prepare('SELECT id, title FROM lists WHERE id = ? AND project_id = ?')
    .get(targetListId, existing.project_id);
  if (!targetList) throw new HttpError(400, 'Target column not found');

  db.exec('BEGIN');
  try {
    // Reorder target column
    const siblings = db
      .prepare('SELECT id FROM tasks WHERE list_id = ? AND id != ? ORDER BY position ASC, id ASC')
      .all(targetListId, taskId)
      .map((r) => r.id);

    const clamped = Math.min(targetPosition, siblings.length);
    siblings.splice(clamped, 0, taskId);

    const updatePos = db.prepare(
      "UPDATE tasks SET list_id = ?, position = ?, updated_at = datetime('now') WHERE id = ?"
    );
    siblings.forEach((id, idx) => updatePos.run(targetListId, idx, id));

    // Re-index source column if moved across columns
    if (existing.list_id !== targetListId) {
      const oldSiblings = db
        .prepare('SELECT id FROM tasks WHERE list_id = ? ORDER BY position ASC, id ASC')
        .all(existing.list_id)
        .map((r) => r.id);
      const reindex = db.prepare('UPDATE tasks SET position = ? WHERE id = ?');
      oldSiblings.forEach((id, idx) => reindex.run(idx, id));
    }
    db.exec('COMMIT');
  } catch (err) {
    db.exec('ROLLBACK');
    throw err;
  }

  const task = getTaskById(taskId);

  if (existing.list_id !== targetListId && task.assignee_id && task.assignee_id !== ctx.user.id) {
    createNotification({
      userId: task.assignee_id,
      actorId: ctx.user.id,
      projectId: existing.project_id,
      taskId: task.id,
      type: 'task_moved',
      message: `${ctx.user.name} moved "${task.title}" to ${targetList.title}`,
    });
  }

  const boardTasks = db
    .prepare(
      `SELECT t.*,
              u.name AS assignee_name, u.email AS assignee_email, u.avatar_color AS assignee_color,
              c.name AS creator_name,
              (SELECT COUNT(*) FROM comments cm WHERE cm.task_id = t.id) AS comment_count
       FROM tasks t
       LEFT JOIN users u ON u.id = t.assignee_id
       LEFT JOIN users c ON c.id = t.creator_id
       WHERE t.project_id = ?
       ORDER BY t.position ASC, t.id ASC`
    )
    .all(existing.project_id);

  broadcastToProject(existing.project_id, {
    type: 'tasks_reordered',
    projectId: existing.project_id,
    tasks: boardTasks,
    movedTaskId: taskId,
    actorName: ctx.user.name,
  });
  sendJson(res, 200, { task, tasks: boardTasks });
}

async function deleteTask(req, res, ctx) {
  const taskId = Number(ctx.params.id);
  const existing = db.prepare('SELECT id, project_id FROM tasks WHERE id = ?').get(taskId);
  if (!existing || !isProjectMember(existing.project_id, ctx.user.id)) {
    throw new HttpError(404, 'Task not found');
  }

  db.prepare('DELETE FROM tasks WHERE id = ?').run(taskId);
  broadcastToProject(existing.project_id, {
    type: 'task_deleted',
    projectId: existing.project_id,
    taskId,
  });
  sendJson(res, 200, { ok: true });
}

module.exports = {
  createTask,
  getTask,
  updateTask,
  moveTask,
  deleteTask,
};
