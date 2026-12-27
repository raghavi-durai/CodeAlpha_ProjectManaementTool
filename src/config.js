'use strict';

const path = require('node:path');
const fs = require('node:fs');
const crypto = require('node:crypto');

const DATA_DIR = path.join(__dirname, '..', 'data');
if (!fs.existsSync(DATA_DIR)) {
  fs.mkdirSync(DATA_DIR, { recursive: true });
}

const SECRET_FILE = path.join(DATA_DIR, '.jwt_secret');
function loadOrCreateSecret() {
  if (process.env.JWT_SECRET) return process.env.JWT_SECRET;
  if (fs.existsSync(SECRET_FILE)) {
    return fs.readFileSync(SECRET_FILE, 'utf8').trim();
  }
  const secret = crypto.randomBytes(48).toString('hex');
  fs.writeFileSync(SECRET_FILE, secret, { mode: 0o600 });
  return secret;
}

module.exports = {
  PORT: Number(process.env.PORT) || 3000,
  DATA_DIR,
  DB_PATH: process.env.DB_PATH || path.join(DATA_DIR, 'taskflow.db'),
  JWT_SECRET: loadOrCreateSecret(),
  JWT_EXPIRES_SEC: 60 * 60 * 24 * 7, // 7 days
  PUBLIC_DIR: path.join(__dirname, '..', 'public'),
};
