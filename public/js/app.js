import { api, getToken, setToken } from './api.js';
import {
  escapeHtml,
  renderAvatar,
  timeAgo,
  toast,
  closeModal,
  initTheme,
  toggleTheme,
} from './ui.js';
import { renderBoard } from './board.js';
import {
  showCreateProjectModal,
  showProjectSettingsModal,
  showMembersModal,
  showAddColumnModal,
  showCreateTaskModal,
  showTaskDetailModal,
} from './modal.js';

const state = {
  user: null,
  projects: [],
  activeProjectId: null,
  activeBoard: null, // { project, lists, tasks }
  notifications: [],
  unreadCount: 0,
  openTaskId: null,
  filters: {
    search: '',
    priority: '',
    assigneeId: '',
    myTasks: false,
  },
  ws: null,
  wsReconnectTimer: null,
};

// ---------------- DOM HELPERS ----------------
const $ = (id) => document.getElementById(id);

function showAuthView() {
  $('auth-view').classList.remove('hidden');
  $('app-view').classList.add('hidden');
  disconnectWs();
}

function showAppView() {
  $('auth-view').classList.add('hidden');
  $('app-view').classList.remove('hidden');
  renderUserCard();
}

function renderUserCard() {
  if (!state.user) return;
  $('current-user-card').innerHTML = `
    ${renderAvatar(state.user.name, state.user.avatar_color)}
    <div class="user-meta">
      <div class="user-name">${escapeHtml(state.user.name)}</div>
      <div class="user-email">${escapeHtml(state.user.email)}</div>
    </div>
  `;
}

function renderSidebarProjects() {
  const nav = $('project-list');
  if (!state.projects.length) {
    nav.innerHTML = '<div class="muted" style="padding:8px 10px;font-size:12.5px">No projects yet</div>';
    return;
  }
  nav.innerHTML = state.projects
    .map(
      (p) => `
      <button class="project-item ${p.id === state.activeProjectId ? 'active' : ''}" data-project-id="${p.id}">
        <span class="project-dot" style="background:${escapeHtml(p.color)}"></span>
        <span class="project-item-name">${escapeHtml(p.name)}</span>
        <span class="project-item-count">${p.task_count || 0}</span>
      </button>
    `
    )
    .join('');

  nav.querySelectorAll('[data-project-id]').forEach((btn) => {
    btn.addEventListener('click', () => {
      $('sidebar').classList.remove('open');
      selectProject(Number(btn.dataset.projectId));
    });
  });
}

function renderBoardHeader() {
  const board = state.activeBoard;
  if (!board) {
    $('board-title').textContent = 'Welcome to TaskFlow';
    $('board-subtitle').textContent = 'Create or select a project to get started';
    $('members-bar').classList.add('hidden');
    $('board-toolbar').classList.add('hidden');
    $('empty-state').classList.remove('hidden');
    $('columns-container').innerHTML = '';
    return;
  }

  const { project } = board;
  $('board-title').textContent = project.name;
  $('board-subtitle').textContent = project.description || `${project.members.length} team member(s)`;
  $('members-bar').classList.remove('hidden');
  $('board-toolbar').classList.remove('hidden');
  $('empty-state').classList.add('hidden');

  const maxShow = 4;
  const shown = project.members.slice(0, maxShow);
  const extra = project.members.length - shown.length;
  $('member-avatars').innerHTML =
    shown.map((m) => renderAvatar(m.name, m.avatar_color, 'sm')).join('') +
    (extra > 0 ? `<span class="avatar sm" style="background:#64748b">+${extra}</span>` : '');

  // Refresh assignee filter options
  const assignSel = $('assignee-filter');
  const prev = assignSel.value;
  assignSel.innerHTML =
    '<option value="">All assignees</option>' +
    project.members.map((m) => `<option value="${m.id}">${escapeHtml(m.name)}</option>`).join('');
  if (prev && project.members.some((m) => String(m.id) === prev)) {
    assignSel.value = prev;
  } else {
    state.filters.assigneeId = '';
  }
}

function redrawBoard() {
  if (!state.activeBoard) return;
  renderBoard({
    lists: state.activeBoard.lists,
    tasks: state.activeBoard.tasks,
    filters: state.filters,
    currentUserId: state.user.id,
    onOpenTask: (taskId) => openTaskDetail(taskId),
    onCreateTaskInList: (listId) => openCreateTask(listId),
    onDeleteList: async (listId, title) => {
      if (!confirm(`Delete column "${title}" and all tasks inside it?`)) return;
      try {
        await api(`/api/projects/${state.activeProjectId}/lists/${listId}`, { method: 'DELETE' });
        state.activeBoard.lists = state.activeBoard.lists.filter((l) => l.id !== listId);
        state.activeBoard.tasks = state.activeBoard.tasks.filter((t) => t.list_id !== listId);
        redrawBoard();
        toast(`Deleted column "${title}"`, 'info');
      } catch (err) {
        toast(err.message, 'error');
      }
    },
    onMoveTask: async (taskId, listId, position) => {
      // Optimistic local move
      const task = state.activeBoard.tasks.find((t) => t.id === taskId);
      if (!task) return;
      const prevTasks = state.activeBoard.tasks.map((t) => ({ ...t }));
      task.list_id = listId;
      const targetSiblings = state.activeBoard.tasks
        .filter((t) => t.list_id === listId && t.id !== taskId)
        .sort((a, b) => a.position - b.position || a.id - b.id);
      targetSiblings.splice(Math.min(position, targetSiblings.length), 0, task);
      targetSiblings.forEach((t, idx) => { t.position = idx; });
      redrawBoard();

      try {
        const res = await api(`/api/tasks/${taskId}/move`, {
          method: 'POST',
          body: { list_id: listId, position },
        });
        state.activeBoard.tasks = res.tasks;
        redrawBoard();
      } catch (err) {
        state.activeBoard.tasks = prevTasks;
        redrawBoard();
        toast(err.message, 'error');
      }
    },
  });
}

function updateProjectCount(projectId, delta) {
  const p = state.projects.find((pr) => pr.id === projectId);
  if (p) {
    p.task_count = Math.max(0, (p.task_count || 0) + delta);
    renderSidebarProjects();
  }
}

function openCreateTask(defaultListId = null) {
  if (!state.activeBoard) return;
  showCreateTaskModal({
    project: state.activeBoard.project,
    lists: state.activeBoard.lists,
    defaultListId,
    onCreated: (task) => {
      if (!state.activeBoard.tasks.some((t) => t.id === task.id)) {
        state.activeBoard.tasks.push(task);
        updateProjectCount(task.project_id, 1);
      }
      redrawBoard();
    },
  });
}

function openTaskDetail(taskId) {
  if (!state.activeBoard) return;
  showTaskDetailModal({
    taskId,
    project: state.activeBoard.project,
    lists: state.activeBoard.lists,
    currentUser: state.user,
    onOpenModalChange: (id) => { state.openTaskId = id; },
    onUpdated: (updated) => {
      const idx = state.activeBoard.tasks.findIndex((t) => t.id === updated.id);
      if (idx !== -1) state.activeBoard.tasks[idx] = updated;
      redrawBoard();
    },
    onDeleted: (deletedId) => {
      state.activeBoard.tasks = state.activeBoard.tasks.filter((t) => t.id !== deletedId);
      updateProjectCount(state.activeProjectId, -1);
      redrawBoard();
    },
  });
}

// ---------------- NOTIFICATIONS ----------------
function renderNotifications() {
  const badge = $('notif-badge');
  if (state.unreadCount > 0) {
    badge.textContent = state.unreadCount > 99 ? '99+' : String(state.unreadCount);
    badge.classList.remove('hidden');
  } else {
    badge.classList.add('hidden');
  }

  const list = $('notif-list');
  if (!state.notifications.length) {
    list.innerHTML = '<div class="notif-empty">You are all caught up!</div>';
    return;
  }
  list.innerHTML = state.notifications
    .map(
      (n) => `
      <button class="notif-item ${n.is_read ? '' : 'unread'}" data-notif-id="${n.id}" data-project-id="${n.project_id || ''}" data-task-id="${n.task_id || ''}">
        ${renderAvatar(n.actor_name || 'System', n.actor_color || '#4f46e5', 'sm')}
        <div class="notif-body">
          <div class="notif-msg">${escapeHtml(n.message)}</div>
          <div class="notif-time">${escapeHtml(timeAgo(n.created_at))}${n.project_name ? ` · ${escapeHtml(n.project_name)}` : ''}</div>
        </div>
      </button>
    `
    )
    .join('');

  list.querySelectorAll('.notif-item').forEach((btn) => {
    btn.addEventListener('click', async () => {
      const id = Number(btn.dataset.notifId);
      const pid = btn.dataset.projectId ? Number(btn.dataset.projectId) : null;
      const tid = btn.dataset.taskId ? Number(btn.dataset.taskId) : null;

      try {
        const res = await api(`/api/notifications/${id}/read`, { method: 'POST' });
        state.unreadCount = res.unreadCount;
        const item = state.notifications.find((x) => x.id === id);
        if (item) item.is_read = 1;
        renderNotifications();
      } catch {
        // ignore
      }

      $('notif-panel').classList.add('hidden');
      if (pid) {
        await selectProject(pid);
        if (tid) openTaskDetail(tid);
      }
    });
  });
}

async function loadNotifications() {
  try {
    const res = await api('/api/notifications');
    state.notifications = res.notifications || [];
    state.unreadCount = res.unreadCount || 0;
    renderNotifications();
  } catch {
    // ignore
  }
}

// ---------------- DATA LOADING ----------------
async function loadProjects() {
  const res = await api('/api/projects');
  state.projects = res.projects || [];
  renderSidebarProjects();

  if (state.projects.length > 0) {
    const exists = state.projects.some((p) => p.id === state.activeProjectId);
    const targetId = exists ? state.activeProjectId : state.projects[0].id;
    await selectProject(targetId);
  } else {
    state.activeProjectId = null;
    state.activeBoard = null;
    renderBoardHeader();
  }
}

async function selectProject(projectId) {
  try {
    const board = await api(`/api/projects/${projectId}`);
    state.activeProjectId = projectId;
    state.activeBoard = board;
    renderSidebarProjects();
    renderBoardHeader();
    redrawBoard();
    subscribeWsProject(projectId);
  } catch (err) {
    toast(err.message, 'error');
  }
}

// ---------------- WEBSOCKET ----------------
function setWsIndicator(online) {
  const pill = $('ws-status');
  const label = $('ws-label');
  pill.className = `ws-pill ${online ? 'online' : 'offline'}`;
  label.textContent = online ? 'Live' : 'Offline';
}

function subscribeWsProject(projectId) {
  if (state.ws && state.ws.readyState === WebSocket.OPEN && projectId) {
    state.ws.send(JSON.stringify({ type: 'subscribe_project', projectId }));
  }
}

function disconnectWs() {
  if (state.wsReconnectTimer) {
    clearTimeout(state.wsReconnectTimer);
    state.wsReconnectTimer = null;
  }
  if (state.ws) {
    try {
      state.ws.close();
    } catch {
      // ignore
    }
    state.ws = null;
  }
  setWsIndicator(false);
}

function connectWs() {
  disconnectWs();
  const token = getToken();
  if (!token) return;

  const proto = location.protocol === 'https:' ? 'wss:' : 'ws:';
  const ws = new WebSocket(`${proto}//${location.host}/ws?token=${encodeURIComponent(token)}`);
  state.ws = ws;

  ws.onopen = () => {
    setWsIndicator(true);
    if (state.activeProjectId) subscribeWsProject(state.activeProjectId);
  };

  ws.onmessage = (event) => {
    let msg;
    try {
      msg = JSON.parse(event.data);
    } catch {
      return;
    }
    handleWsEvent(msg);
  };

  ws.onclose = () => {
    setWsIndicator(false);
    if (getToken()) {
      state.wsReconnectTimer = setTimeout(connectWs, 3000);
    }
  };
  ws.onerror = () => {
    setWsIndicator(false);
  };
}

function handleWsEvent(msg) {
  switch (msg.type) {
    case 'notification': {
      state.notifications.unshift(msg.notification);
      state.unreadCount += 1;
      renderNotifications();
      toast(msg.notification.message, 'info');
      break;
    }
    case 'projects_changed': {
      loadProjects();
      break;
    }
    case 'project_updated': {
      const idx = state.projects.findIndex((p) => p.id === msg.project.id);
      if (idx !== -1) state.projects[idx] = { ...state.projects[idx], ...msg.project };
      if (state.activeBoard && state.activeBoard.project.id === msg.project.id) {
        state.activeBoard.project = { ...state.activeBoard.project, ...msg.project };
        renderBoardHeader();
      }
      renderSidebarProjects();
      break;
    }
    case 'project_deleted': {
      state.projects = state.projects.filter((p) => p.id !== msg.projectId);
      if (state.activeProjectId === msg.projectId) {
        state.activeProjectId = null;
        state.activeBoard = null;
        closeModal();
        loadProjects();
      } else {
        renderSidebarProjects();
      }
      break;
    }
    case 'task_created': {
      if (state.activeBoard && msg.projectId === state.activeProjectId) {
        if (!state.activeBoard.tasks.some((t) => t.id === msg.task.id)) {
          state.activeBoard.tasks.push(msg.task);
          updateProjectCount(msg.projectId, 1);
          redrawBoard();
        }
      }
      break;
    }
    case 'task_updated': {
      if (state.activeBoard && msg.projectId === state.activeProjectId) {
        const idx = state.activeBoard.tasks.findIndex((t) => t.id === msg.task.id);
        if (idx !== -1) state.activeBoard.tasks[idx] = msg.task;
        redrawBoard();
        if (window.__activeTaskModal && window.__activeTaskModal.taskId === msg.task.id) {
          window.__activeTaskModal.syncTask(msg.task);
        }
      }
      break;
    }
    case 'tasks_reordered': {
      if (state.activeBoard && msg.projectId === state.activeProjectId) {
        state.activeBoard.tasks = msg.tasks;
        redrawBoard();
      }
      break;
    }
    case 'task_deleted': {
      if (state.activeBoard && msg.projectId === state.activeProjectId) {
        const existed = state.activeBoard.tasks.some((t) => t.id === msg.taskId);
        state.activeBoard.tasks = state.activeBoard.tasks.filter((t) => t.id !== msg.taskId);
        if (existed) updateProjectCount(msg.projectId, -1);
        redrawBoard();
        if (window.__activeTaskModal && window.__activeTaskModal.taskId === msg.taskId) {
          window.__activeTaskModal = null;
          closeModal();
          toast('This task was deleted by a teammate', 'info');
        }
      }
      break;
    }
    case 'comment_added': {
      if (state.activeBoard && msg.projectId === state.activeProjectId) {
        const t = state.activeBoard.tasks.find((x) => x.id === msg.taskId);
        if (t) {
          t.comment_count = (t.comment_count || 0) + 1;
          redrawBoard();
        }
        if (window.__activeTaskModal && window.__activeTaskModal.taskId === msg.taskId) {
          window.__activeTaskModal.addComment(msg.comment);
        }
      }
      break;
    }
    case 'comment_deleted': {
      if (state.activeBoard && msg.projectId === state.activeProjectId) {
        const t = state.activeBoard.tasks.find((x) => x.id === msg.taskId);
        if (t) {
          t.comment_count = Math.max(0, (t.comment_count || 0) - 1);
          redrawBoard();
        }
        if (window.__activeTaskModal && window.__activeTaskModal.taskId === msg.taskId) {
          window.__activeTaskModal.removeComment(msg.commentId);
        }
      }
      break;
    }
    case 'list_created': {
      if (state.activeBoard && msg.projectId === state.activeProjectId) {
        if (!state.activeBoard.lists.some((l) => l.id === msg.list.id)) {
          state.activeBoard.lists.push(msg.list);
          redrawBoard();
        }
      }
      break;
    }
    case 'list_deleted': {
      if (state.activeBoard && msg.projectId === state.activeProjectId) {
        state.activeBoard.lists = state.activeBoard.lists.filter((l) => l.id !== msg.listId);
        state.activeBoard.tasks = state.activeBoard.tasks.filter((t) => t.list_id !== msg.listId);
        redrawBoard();
      }
      break;
    }
    case 'member_added': {
      if (state.activeBoard && msg.projectId === state.activeProjectId) {
        if (!state.activeBoard.project.members.some((m) => m.id === msg.member.id)) {
          state.activeBoard.project.members.push(msg.member);
          renderBoardHeader();
        }
      }
      break;
    }
    case 'member_removed': {
      if (state.activeBoard && msg.projectId === state.activeProjectId) {
        state.activeBoard.project.members = state.activeBoard.project.members.filter(
          (m) => m.id !== msg.userId
        );
        state.activeBoard.tasks.forEach((t) => {
          if (t.assignee_id === msg.userId) {
            t.assignee_id = null;
            t.assignee_name = null;
          }
        });
        renderBoardHeader();
        redrawBoard();
      }
      break;
    }
    default:
      break;
  }
}

// ---------------- AUTH & INIT ----------------
async function enterWorkspace(user) {
  state.user = user;
  showAppView();
  connectWs();
  await Promise.all([loadProjects(), loadNotifications()]);
}

function bindEvents() {
  // Auth tabs
  $('tab-login').onclick = () => {
    $('tab-login').classList.add('active');
    $('tab-register').classList.remove('active');
    $('login-form').classList.remove('hidden');
    $('register-form').classList.add('hidden');
  };
  $('tab-register').onclick = () => {
    $('tab-register').classList.add('active');
    $('tab-login').classList.remove('active');
    $('register-form').classList.remove('hidden');
    $('login-form').classList.add('hidden');
  };

  // Demo quick-fill
  document.querySelectorAll('.demo-btn').forEach((btn) => {
    btn.onclick = () => {
      $('login-email').value = btn.dataset.email;
      $('login-password').value = 'password123';
    };
  });

  // Login submit
  $('login-form').onsubmit = async (e) => {
    e.preventDefault();
    const errEl = $('login-error');
    errEl.classList.add('hidden');
    try {
      const { token, user } = await api('/api/auth/login', {
        method: 'POST',
        body: {
          email: $('login-email').value.trim(),
          password: $('login-password').value,
        },
      });
      setToken(token);
      await enterWorkspace(user);
    } catch (err) {
      errEl.textContent = err.message;
      errEl.classList.remove('hidden');
    }
  };

  // Register submit
  $('register-form').onsubmit = async (e) => {
    e.preventDefault();
    const errEl = $('reg-error');
    errEl.classList.add('hidden');
    try {
      const { token, user } = await api('/api/auth/register', {
        method: 'POST',
        body: {
          name: $('reg-name').value.trim(),
          email: $('reg-email').value.trim(),
          password: $('reg-password').value,
        },
      });
      setToken(token);
      toast(`Welcome, ${user.name}!`, 'success');
      await enterWorkspace(user);
    } catch (err) {
      errEl.textContent = err.message;
      errEl.classList.remove('hidden');
    }
  };

  // Logout
  $('logout-btn').onclick = () => {
    setToken(null);
    state.user = null;
    state.projects = [];
    state.activeProjectId = null;
    state.activeBoard = null;
    showAuthView();
  };

  // Theme toggle
  $('theme-toggle-btn').onclick = toggleTheme;

  // Mobile sidebar
  $('sidebar-toggle-btn').onclick = () => $('sidebar').classList.add('open');
  $('sidebar-close-btn').onclick = () => $('sidebar').classList.remove('open');

  // New project buttons
  const openNewProj = () =>
    showCreateProjectModal({
      onCreated: (project) => {
        state.projects.unshift(project);
        selectProject(project.id);
      },
    });
  $('new-project-btn').onclick = openNewProj;
  $('empty-new-project-btn').onclick = openNewProj;

  // Project settings
  $('project-settings-btn').onclick = () => {
    if (!state.activeBoard) return;
    showProjectSettingsModal({
      project: state.activeBoard.project,
      onUpdated: (updated) => {
        state.activeBoard.project = updated;
        const idx = state.projects.findIndex((p) => p.id === updated.id);
        if (idx !== -1) state.projects[idx] = { ...state.projects[idx], ...updated };
        renderSidebarProjects();
        renderBoardHeader();
      },
      onDeleted: (deletedId) => {
        state.projects = state.projects.filter((p) => p.id !== deletedId);
        state.activeProjectId = null;
        state.activeBoard = null;
        loadProjects();
      },
    });
  };

  // Members modal
  $('manage-members-btn').onclick = () => {
    if (!state.activeBoard) return;
    showMembersModal({
      project: state.activeBoard.project,
      currentUser: state.user,
      onChanged: (updated) => {
        state.activeBoard.project = updated;
        renderBoardHeader();
      },
    });
  };

  // Toolbar buttons
  $('add-column-btn').onclick = () => {
    if (!state.activeProjectId) return;
    showAddColumnModal({
      projectId: state.activeProjectId,
      onCreated: (list) => {
        if (!state.activeBoard.lists.some((l) => l.id === list.id)) {
          state.activeBoard.lists.push(list);
          redrawBoard();
        }
      },
    });
  };
  $('new-task-btn').onclick = () => openCreateTask();

  // Filters
  $('search-input').oninput = (e) => {
    state.filters.search = e.target.value;
    redrawBoard();
  };
  $('priority-filter').onchange = (e) => {
    state.filters.priority = e.target.value;
    redrawBoard();
  };
  $('assignee-filter').onchange = (e) => {
    state.filters.assigneeId = e.target.value;
    redrawBoard();
  };
  $('my-tasks-filter').onchange = (e) => {
    state.filters.myTasks = e.target.checked;
    redrawBoard();
  };

  // Notifications dropdown
  $('notif-btn').onclick = (e) => {
    e.stopPropagation();
    $('notif-panel').classList.toggle('hidden');
  };
  $('mark-all-read-btn').onclick = async (e) => {
    e.stopPropagation();
    try {
      await api('/api/notifications/read-all', { method: 'POST' });
      state.notifications.forEach((n) => { n.is_read = 1; });
      state.unreadCount = 0;
      renderNotifications();
    } catch (err) {
      toast(err.message, 'error');
    }
  };
  document.addEventListener('click', (e) => {
    const panel = $('notif-panel');
    if (!panel.classList.contains('hidden') && !panel.contains(e.target) && e.target !== $('notif-btn')) {
      panel.classList.add('hidden');
    }
  });

  // Close modal on overlay click or Escape
  $('modal-overlay').addEventListener('click', (e) => {
    if (e.target === $('modal-overlay')) {
      window.__activeTaskModal = null;
      closeModal();
    }
  });
  document.addEventListener('keydown', (e) => {
    if (e.key === 'Escape' && !$('modal-overlay').classList.contains('hidden')) {
      window.__activeTaskModal = null;
      closeModal();
    }
  });
}

async function bootstrap() {
  initTheme();
  bindEvents();

  if (!getToken()) {
    showAuthView();
    return;
  }

  try {
    const { user } = await api('/api/auth/me');
    await enterWorkspace(user);
  } catch {
    setToken(null);
    showAuthView();
  }
}

bootstrap();
