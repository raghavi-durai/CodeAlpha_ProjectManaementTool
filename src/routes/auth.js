'use strict';

const { db, getPublicUser } = require('../db');
const { hashPassword, verifyPassword, signToken, randomAvatarColor } = require('../auth');
const { HttpError, readJson, sendJson } = require('../http');

const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

async function register(req, res) {
  const body = await readJson(req);
  const name = String(body.name || '').trim();
  const email = String(body.email || '').trim().toLowerCase();
  const password = String(body.password || '');

  if (name.length < 2) throw new HttpError(400, 'Name must be at least 2 characters');
  if (!EMAIL_RE.test(email)) throw new HttpError(400, 'Please enter a valid email address');
  if (password.length < 6) throw new HttpError(400, 'Password must be at least 6 characters');

  const existing = db.prepare('SELECT id FROM users WHERE email = ?').get(email);
  if (existing) throw new HttpError(409, 'An account with this email already exists');

  const hash = hashPassword(password);
  const color = randomAvatarColor();
  const result = db
    .prepare('INSERT INTO users (name, email, password_hash, avatar_color) VALUES (?, ?, ?, ?)')
    .run(name, email, hash, color);

  const user = getPublicUser(Number(result.lastInsertRowid));
  const token = signToken({ sub: user.id, email: user.email });
  sendJson(res, 201, { token, user });
}

async function login(req, res) {
  const body = await readJson(req);
  const email = String(body.email || '').trim().toLowerCase();
  const password = String(body.password || '');

  if (!email || !password) throw new HttpError(400, 'Email and password are required');

  const row = db.prepare('SELECT * FROM users WHERE email = ?').get(email);
  if (!row || !verifyPassword(password, row.password_hash)) {
    throw new HttpError(401, 'Invalid email or password');
  }

  const user = {
    id: row.id,
    name: row.name,
    email: row.email,
    avatar_color: row.avatar_color,
    created_at: row.created_at,
  };
  const token = signToken({ sub: user.id, email: user.email });
  sendJson(res, 200, { token, user });
}

async function me(req, res, ctx) {
  sendJson(res, 200, { user: ctx.user });
}

async function listUsers(req, res) {
  const q = (new URL(req.url, 'http://localhost').searchParams.get('q') || '').trim().toLowerCase();
  let users;
  if (q) {
    const like = `%${q}%`;
    users = db
      .prepare(
        `SELECT id, name, email, avatar_color
         FROM users
         WHERE LOWER(name) LIKE ? OR LOWER(email) LIKE ?
         ORDER BY name ASC
         LIMIT 25`
      )
      .all(like, like);
  } else {
    users = db
      .prepare('SELECT id, name, email, avatar_color FROM users ORDER BY name ASC LIMIT 50')
      .all();
  }
  sendJson(res, 200, { users });
}

module.exports = { register, login, me, listUsers };
