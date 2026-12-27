'use strict';

const { db, isProjectMember } = require('../db');
const { HttpError, readJson, sendJson } = require('../http');
const { createNotification } = require('../notify');
const { broadcastToProject, broadcastToProjectMembers, sendToUser } = require('../ws');

const DEFAULT_LISTS = ['To Do', 'In Progress', 'In Review', 'Done'];
const PROJECT_COLORS = [
  '#4f46e5', '#0891b2', '#059669', '#d97706',
  '#dc2626', '#7c3aed', '#db2777', '#2563eb',
];

function getProjectSummary(projectId, currentUserId) {
  const project = db
    .prepare(
      `SELECT p.*, pm.role AS my_role,
              (SELECT COUNT(*) FROM tasks t WHERE t.project_id = p.id) AS task_count,
              (SELECT COUNT(*) FROM tasks t JOIN lists l ON l.id = t.list_id
               WHERE t.project_id = p.id AND LOWER(l.title) = 'done') AS done_count
       FROM projects p
       JOIN project_members pm ON pm.project_id = p.id AND pm.user_id = ?
       WHERE p.id = ?`
    )
    .get(currentUserId, projectId);
  if (!project) return null;
  project.members = db
    .prepare(
      `SELECT u.id, u.name, u.email, u.avatar_color, pm.role, pm.joined_at
       FROM project_members pm
       JOIN users u ON u.id = pm.user_id
       WHERE pm.project_id = ?
       ORDER BY CASE WHEN pm.role = 'owner' THEN 0 ELSE 1 END, u.name ASC`
    )
    .all(projectId);
  return project;
}

function getFullBoard(projectId, currentUserId) {
  const project = getProjectSummary(projectId, currentUserId);
  if (!project) return null;

  const lists = db
    .prepare('SELECT id, project_id, title, position FROM lists WHERE project_id = ? ORDER BY position ASC, id ASC')
    .all(projectId);

  const tasks = db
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
    .all(projectId);

  return { project, lists, tasks };
}

async function listProjects(req, res, ctx) {
  const rows = db
    .prepare(
      `SELECT p.id
       FROM projects p
       JOIN project_members pm ON pm.project_id = p.id
       WHERE pm.user_id = ?
       ORDER BY p.created_at DESC, p.id DESC`
    )
    .all(ctx.user.id);

  const projects = rows.map((r) => getProjectSummary(r.id, ctx.user.id)).filter(Boolean);
  sendJson(res, 200, { projects });
}

async function createProject(req, res, ctx) {
  const body = await readJson(req);
  const name = String(body.name || '').trim();
  const description = String(body.description || '').trim();
  const color = PROJECT_COLORS.includes(body.color) ? body.color : PROJECT_COLORS[0];
  const memberEmails = Array.isArray(body.memberEmails) ? body.memberEmails : [];

  if (name.length < 2) throw new HttpError(400, 'Project name must be at least 2 characters');
  if (name.length > 80) throw new HttpError(400, 'Project name must be under 80 characters');

  const insertProject = db.prepare(
    'INSERT INTO projects (name, description, color, owner_id) VALUES (?, ?, ?, ?)'
  );
  const insertMember = db.prepare(
    'INSERT OR IGNORE INTO project_members (project_id, user_id, role) VALUES (?, ?, ?)'
  );
  const insertList = db.prepare(
    'INSERT INTO lists (project_id, title, position) VALUES (?, ?, ?)'
  );

  let projectId;
  db.exec('BEGIN');
  try {
    const result = insertProject.run(name, description, color, ctx.user.id);
    projectId = Number(result.lastInsertRowid);
    insertMember.run(projectId, ctx.user.id, 'owner');
    DEFAULT_LISTS.forEach((title, idx) => insertList.run(projectId, title, idx));

    const invitedUsers = [];
    for (const rawEmail of memberEmails) {
      const email = String(rawEmail || '').trim().toLowerCase();
      if (!email) continue;
      const u = db.prepare('SELECT id, name FROM users WHERE email = ?').get(email);
      if (u && u.id !== ctx.user.id) {
        insertMember.run(projectId, u.id, 'member');
        invitedUsers.push(u);
      }
    }
    db.exec('COMMIT');

    for (const u of invitedUsers) {
      createNotification({
        userId: u.id,
        actorId: ctx.user.id,
        projectId,
        type: 'project_invite',
        message: `${ctx.user.name} added you to project "${name}"`,
      });
      sendToUser(u.id, { type: 'projects_changed', projectId });
    }
  } catch (err) {
    db.exec('ROLLBACK');
    throw err;
  }

  const project = getProjectSummary(projectId, ctx.user.id);
  sendJson(res, 201, { project });
}

async function getProject(req, res, ctx) {
  const projectId = Number(ctx.params.id);
  if (!isProjectMember(projectId, ctx.user.id)) {
    throw new HttpError(404, 'Project not found or access denied');
  }
  const board = getFullBoard(projectId, ctx.user.id);
  sendJson(res, 200, board);
}

async function updateProject(req, res, ctx) {
  const projectId = Number(ctx.params.id);
  const role = isProjectMember(projectId, ctx.user.id);
  if (!role) throw new HttpError(404, 'Project not found');
  if (role !== 'owner') throw new HttpError(403, 'Only project owners can edit project settings');

  const body = await readJson(req);
  const existing = db.prepare('SELECT * FROM projects WHERE id = ?').get(projectId);
  const name = body.name !== undefined ? String(body.name).trim() : existing.name;
  const description =
    body.description !== undefined ? String(body.description).trim() : existing.description;
  const color =
    body.color !== undefined && PROJECT_COLORS.includes(body.color) ? body.color : existing.color;

  if (name.length < 2) throw new HttpError(400, 'Project name must be at least 2 characters');

  db.prepare('UPDATE projects SET name = ?, description = ?, color = ? WHERE id = ?').run(
    name,
    description,
    color,
    projectId
  );

  const project = getProjectSummary(projectId, ctx.user.id);
  broadcastToProjectMembers(projectId, { type: 'project_updated', project });
  sendJson(res, 200, { project });
}

async function deleteProject(req, res, ctx) {
  const projectId = Number(ctx.params.id);
  const role = isProjectMember(projectId, ctx.user.id);
  if (!role) throw new HttpError(404, 'Project not found');
  if (role !== 'owner') throw new HttpError(403, 'Only project owners can delete this project');

  const members = db
    .prepare('SELECT user_id FROM project_members WHERE project_id = ?')
    .all(projectId)
    .map((m) => m.user_id);

  db.prepare('DELETE FROM projects WHERE id = ?').run(projectId);

  for (const uid of members) {
    sendToUser(uid, { type: 'project_deleted', projectId });
  }
  sendJson(res, 200, { ok: true });
}

async function addMember(req, res, ctx) {
  const projectId = Number(ctx.params.id);
  if (!isProjectMember(projectId, ctx.user.id)) {
    throw new HttpError(404, 'Project not found or access denied');
  }

  const body = await readJson(req);
  const email = String(body.email || '').trim().toLowerCase();
  const userId = body.userId ? Number(body.userId) : null;

  let target = null;
  if (userId) {
    target = db.prepare('SELECT id, name, email, avatar_color FROM users WHERE id = ?').get(userId);
  } else if (email) {
    target = db
      .prepare('SELECT id, name, email, avatar_color FROM users WHERE email = ?')
      .get(email);
  } else {
    throw new HttpError(400, 'Please provide a user email');
  }

  if (!target) throw new HttpError(404, 'No user found with that email');

  const already = isProjectMember(projectId, target.id);
  if (already) throw new HttpError(409, 'User is already a member of this project');

  db.prepare('INSERT INTO project_members (project_id, user_id, role) VALUES (?, ?, ?)').run(
    projectId,
    target.id,
    'member'
  );

  const proj = db.prepare('SELECT name FROM projects WHERE id = ?').get(projectId);
  createNotification({
    userId: target.id,
    actorId: ctx.user.id,
    projectId,
    type: 'project_invite',
    message: `${ctx.user.name} added you to "${proj.name}"`,
  });

  const project = getProjectSummary(projectId, ctx.user.id);
  broadcastToProject(projectId, { type: 'member_added', projectId, member: { ...target, role: 'member' } });
  sendToUser(target.id, { type: 'projects_changed', projectId });
  sendJson(res, 201, { project, member: { ...target, role: 'member' } });
}

async function removeMember(req, res, ctx) {
  const projectId = Number(ctx.params.id);
  const targetUserId = Number(ctx.params.userId);
  const role = isProjectMember(projectId, ctx.user.id);
  if (!role) throw new HttpError(404, 'Project not found');
  if (role !== 'owner' && ctx.user.id !== targetUserId) {
    throw new HttpError(403, 'Only project owners can remove other members');
  }

  const targetRole = isProjectMember(projectId, targetUserId);
  if (!targetRole) throw new HttpError(404, 'Member not found in this project');
  if (targetRole === 'owner') {
    throw new HttpError(400, 'Project owner cannot be removed');
  }

  db.prepare('DELETE FROM project_members WHERE project_id = ? AND user_id = ?').run(
    projectId,
    targetUserId
  );
  // Unassign tasks owned by removed member in this project
  db.prepare('UPDATE tasks SET assignee_id = NULL WHERE project_id = ? AND assignee_id = ?').run(
    projectId,
    targetUserId
  );

  broadcastToProject(projectId, { type: 'member_removed', projectId, userId: targetUserId });
  sendToUser(targetUserId, { type: 'project_deleted', projectId });
  sendJson(res, 200, { ok: true });
}

async function createList(req, res, ctx) {
  const projectId = Number(ctx.params.id);
  if (!isProjectMember(projectId, ctx.user.id)) {
    throw new HttpError(404, 'Project not found');
  }
  const body = await readJson(req);
  const title = String(body.title || '').trim();
  if (!title) throw new HttpError(400, 'Column title is required');
  if (title.length > 40) throw new HttpError(400, 'Column title must be under 40 characters');

  const maxRow = db
    .prepare('SELECT COALESCE(MAX(position), -1) AS max_pos FROM lists WHERE project_id = ?')
    .get(projectId);
  const result = db
    .prepare('INSERT INTO lists (project_id, title, position) VALUES (?, ?, ?)')
    .run(projectId, title, maxRow.max_pos + 1);

  const list = db
    .prepare('SELECT id, project_id, title, position FROM lists WHERE id = ?')
    .get(Number(result.lastInsertRowid));

  broadcastToProject(projectId, { type: 'list_created', projectId, list });
  sendJson(res, 201, { list });
}

async function deleteList(req, res, ctx) {
  const projectId = Number(ctx.params.id);
  const listId = Number(ctx.params.listId);
  if (!isProjectMember(projectId, ctx.user.id)) {
    throw new HttpError(404, 'Project not found');
  }
  const existing = db
    .prepare('SELECT id FROM lists WHERE id = ? AND project_id = ?')
    .get(listId, projectId);
  if (!existing) throw new HttpError(404, 'Column not found');

  const countRow = db
    .prepare('SELECT COUNT(*) AS cnt FROM lists WHERE project_id = ?')
    .get(projectId);
  if (countRow.cnt <= 1) {
    throw new HttpError(400, 'A project must have at least one column');
  }

  db.prepare('DELETE FROM lists WHERE id = ?').run(listId);
  broadcastToProject(projectId, { type: 'list_deleted', projectId, listId });
  sendJson(res, 200, { ok: true });
}

module.exports = {
  listProjects,
  createProject,
  getProject,
  updateProject,
  deleteProject,
  addMember,
  removeMember,
  createList,
  deleteList,
};
