# TaskFlow — Collaborative Project Management Tool

A full-stack collaborative project management app (similar to Trello / Asana) built with zero external dependencies using Node.js built-ins (`http`, `node:sqlite`, `crypto`, RFC 6455 WebSockets) and a responsive vanilla ES6+ frontend.

## Features

- **Authentication System**: Register and sign in with salted `scrypt` password hashing and HMAC-SHA256 JWT tokens.
- **Group Projects & Team Management**: Create projects with custom colors and descriptions, invite/add members by email or from user suggestions, and manage project roles (owner/member).
- **Kanban Project Boards & Task Cards**: Drag-and-drop tasks across columns (`To Do`, `In Progress`, `In Review`, `Done` + custom columns), assign teammates, set priorities (`low`, `medium`, `high`, `urgent`), track due dates with overdue indicators, and filter by search query, priority, assignee, or "My tasks".
- **Comments & Communication**: Threaded comments inside every task detail modal with `Ctrl+Enter` quick send and live updates.
- **Bonus — Real-Time Updates & Notifications (WebSockets)**: Built-in WebSocket server (`/ws`) pushes live board updates (task creation, edits, moves, deletions, comments, column changes, member changes) and user-specific notifications (unread badge, dropdown panel, click-to-open task, toast alerts).
- **Light & Dark Theme**: Toggleable theme persisted in `localStorage`.

## Quick Start

Requires **Node.js 22.5+** (for built-in `node:sqlite`). No `npm install` needed!

```bash
npm start
```

Then open [http://localhost:3000](http://localhost:3000).

## Demo Accounts

The database is automatically seeded on first launch with 3 demo accounts (password for all: `password123`):

| Name | Email |
| --- | --- |
| Alex Rivera | `alex@taskflow.io` |
| Maya Lin | `maya@taskflow.io` |
| Sam Patel | `sam@taskflow.io` |

Open two browser windows (or an incognito window) signed in as two different demo users to see real-time WebSocket board sync and live notifications in action!

## API Overview

- **Auth**: `POST /api/auth/register`, `POST /api/auth/login`, `GET /api/auth/me`, `GET /api/users`
- **Projects**: `GET /api/projects`, `POST /api/projects`, `GET /api/projects/:id`, `PATCH /api/projects/:id`, `DELETE /api/projects/:id`
- **Members**: `POST /api/projects/:id/members`, `DELETE /api/projects/:id/members/:userId`
- **Columns**: `POST /api/projects/:id/lists`, `DELETE /api/projects/:id/lists/:listId`
- **Tasks**: `POST /api/projects/:id/tasks`, `GET /api/tasks/:id`, `PATCH /api/tasks/:id`, `POST /api/tasks/:id/move`, `DELETE /api/tasks/:id`
- **Comments**: `GET /api/tasks/:id/comments`, `POST /api/tasks/:id/comments`, `DELETE /api/comments/:id`
- **Notifications**: `GET /api/notifications`, `POST /api/notifications/:id/read`, `POST /api/notifications/read-all`
- **WebSocket**: `ws://localhost:3000/ws?token=<jwt>`

## Project Structure

```
server.js                  # HTTP server, API router, static files, WebSocket attach
src/
  config.js                # Port, SQLite DB path, persistent JWT secret
  db.js                    # SQLite schema & membership helpers
  auth.js                  # scrypt password hashing & HMAC-SHA256 JWT
  ws.js                    # RFC 6455 WebSocket server & room broadcasting
  http.js                  # JSON request/response helpers
  notify.js                # Notification persistence & live push
  seed.js                  # Demo data seeder
  routes/                  # auth, projects, tasks, comments, notifications
public/
  index.html               # App shell (auth view, workspace, modals)
  styles.css               # Responsive light/dark UI styles
  js/                      # api.js, ui.js, board.js, modal.js, app.js
```
