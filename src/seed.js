'use strict';

const { db } = require('./db');
const { hashPassword } = require('./auth');

function seedIfEmpty() {
  const count = db.prepare('SELECT COUNT(*) AS cnt FROM users').get().cnt;
  if (count > 0) return false;

  const insertUser = db.prepare(
    'INSERT INTO users (name, email, password_hash, avatar_color) VALUES (?, ?, ?, ?)'
  );
  const pw = hashPassword('password123');

  const alexId = Number(insertUser.run('Alex Rivera', 'alex@taskflow.io', pw, '#4f46e5').lastInsertRowid);
  const mayaId = Number(insertUser.run('Maya Lin', 'maya@taskflow.io', pw, '#0891b2').lastInsertRowid);
  const samId = Number(insertUser.run('Sam Patel', 'sam@taskflow.io', pw, '#059669').lastInsertRowid);

  const insertProject = db.prepare(
    'INSERT INTO projects (name, description, color, owner_id) VALUES (?, ?, ?, ?)'
  );
  const insertMember = db.prepare(
    'INSERT INTO project_members (project_id, user_id, role) VALUES (?, ?, ?)'
  );
  const insertList = db.prepare(
    'INSERT INTO lists (project_id, title, position) VALUES (?, ?, ?)'
  );
  const insertTask = db.prepare(
    `INSERT INTO tasks (project_id, list_id, title, description, priority, due_date, assignee_id, creator_id, position)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`
  );
  const insertComment = db.prepare(
    'INSERT INTO comments (task_id, user_id, body) VALUES (?, ?, ?)'
  );
  const insertNotif = db.prepare(
    `INSERT INTO notifications (user_id, actor_id, project_id, task_id, type, message, is_read)
     VALUES (?, ?, ?, ?, ?, ?, ?)`
  );

  // Date helpers
  const dayOffset = (n) => {
    const d = new Date(Date.now() + n * 86400000);
    return d.toISOString().slice(0, 10);
  };

  // Project 1: Product Launch Q1
  const p1 = Number(
    insertProject.run(
      'Product Launch Q1',
      'Coordinating engineering, design, and marketing deliverables for the v2.0 public release.',
      '#4f46e5',
      alexId
    ).lastInsertRowid
  );
  insertMember.run(p1, alexId, 'owner');
  insertMember.run(p1, mayaId, 'member');
  insertMember.run(p1, samId, 'member');

  const p1Todo = Number(insertList.run(p1, 'To Do', 0).lastInsertRowid);
  const p1Prog = Number(insertList.run(p1, 'In Progress', 1).lastInsertRowid);
  const p1Rev = Number(insertList.run(p1, 'In Review', 2).lastInsertRowid);
  const p1Done = Number(insertList.run(p1, 'Done', 3).lastInsertRowid);

  const t1 = Number(
    insertTask.run(
      p1, p1Todo,
      'Finalize pricing page copy',
      'Align tier feature matrix with sales feedback and update annual discount messaging.',
      'high', dayOffset(4), mayaId, alexId, 0
    ).lastInsertRowid
  );
  insertTask.run(
    p1, p1Todo,
    'Prepare launch announcement email',
    'Draft release highlights, screenshots, and CTA link for existing beta users.',
    'medium', dayOffset(7), samId, alexId, 1
  );
  const t3 = Number(
    insertTask.run(
      p1, p1Prog,
      'Implement real-time notification bell',
      'Connect WebSocket events to the header bell badge and slide-over notification panel.',
      'urgent', dayOffset(2), alexId, alexId, 0
    ).lastInsertRowid
  );
  insertTask.run(
    p1, p1Prog,
    'Audit mobile Kanban touch scrolling',
    'Verify horizontal column snapping and card spacing on narrow viewports.',
    'medium', dayOffset(5), mayaId, samId, 1
  );
  const t5 = Number(
    insertTask.run(
      p1, p1Rev,
      'Security review for JWT & WebSocket auth',
      'Confirm HMAC signature verification, token expiration, and project membership checks.',
      'high', dayOffset(1), samId, alexId, 0
    ).lastInsertRowid
  );
  insertTask.run(
    p1, p1Done,
    'Design new brand color tokens',
    'Create accessible light and dark mode CSS variable palettes.',
    'low', dayOffset(-2), mayaId, mayaId, 0
  );

  insertComment.run(t3, mayaId, 'The unread badge looks super clean! Can we also allow clicking a notification to jump right to the task modal?');
  insertComment.run(t3, alexId, 'Great idea — wiring that up now so clicking opens the project and task directly.');
  insertComment.run(t1, samId, 'Sales asked if we can highlight the Team plan as recommended.');
  insertComment.run(t5, alexId, 'All WebSocket upgrades validate the Bearer JWT before accepting.');

  // Project 2: Mobile App Redesign
  const p2 = Number(
    insertProject.run(
      'Mobile App Redesign',
      'Refreshed onboarding flow, offline sync engine, and dark mode support.',
      '#0891b2',
      mayaId
    ).lastInsertRowid
  );
  insertMember.run(p2, mayaId, 'owner');
  insertMember.run(p2, alexId, 'member');

  const p2Todo = Number(insertList.run(p2, 'To Do', 0).lastInsertRowid);
  const p2Prog = Number(insertList.run(p2, 'In Progress', 1).lastInsertRowid);
  insertList.run(p2, 'In Review', 2);
  insertList.run(p2, 'Done', 3);

  insertTask.run(
    p2, p2Todo,
    'Prototype swipe gestures for task cards',
    'Right swipe marks complete; left swipe opens quick actions.',
    'medium', dayOffset(6), alexId, mayaId, 0
  );
  insertTask.run(
    p2, p2Prog,
    'Refine onboarding empty states',
    'Add friendly illustrations and quick-start checklist for first-time teams.',
    'high', dayOffset(3), mayaId, mayaId, 0
  );

  // Seed notifications for Alex
  insertNotif.run(
    alexId, mayaId, p1, t3, 'comment_added',
    'Maya Lin commented on "Implement real-time notification bell"', 0
  );
  insertNotif.run(
    alexId, mayaId, p2, null, 'project_invite',
    'Maya Lin added you to "Mobile App Redesign"', 0
  );
  insertNotif.run(
    mayaId, alexId, p1, t1, 'task_assigned',
    'Alex Rivera assigned you "Finalize pricing page copy"', 0
  );

  return true;
}

if (require.main === module) {
  const seeded = seedIfEmpty();
  console.log(seeded ? 'Database seeded with sample data.' : 'Database already has data; skipped seeding.');
}

module.exports = { seedIfEmpty };
