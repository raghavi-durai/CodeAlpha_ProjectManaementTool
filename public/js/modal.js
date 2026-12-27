import { api } from './api.js';
import {
  escapeHtml,
  renderAvatar,
  timeAgo,
  openModal,
  closeModal,
  toast,
  PROJECT_COLORS,
} from './ui.js';

export function showCreateProjectModal({ onCreated }) {
  let selectedColor = PROJECT_COLORS[0];
  openModal(`
    <div class="modal-header">
      <h3>Create Group Project</h3>
      <button class="icon-btn-sm" id="m-close" aria-label="Close">✕</button>
    </div>
    <form id="project-form">
      <div class="modal-body">
        <div class="field">
          <label for="pf-name">Project name</label>
          <input id="pf-name" type="text" placeholder="e.g. Website Redesign" required minlength="2" maxlength="80" autofocus />
        </div>
        <div class="field">
          <label for="pf-desc">Description</label>
          <textarea id="pf-desc" placeholder="What is this team working on?"></textarea>
        </div>
        <div class="field">
          <label>Color</label>
          <div class="color-swatches">
            ${PROJECT_COLORS.map(
              (c, idx) =>
                `<button type="button" class="color-swatch ${idx === 0 ? 'selected' : ''}" data-color="${c}" style="background:${c}" aria-label="${c}"></button>`
            ).join('')}
          </div>
        </div>
        <div class="field">
          <label for="pf-members">Invite teammates (optional emails, comma-separated)</label>
          <input id="pf-members" type="text" placeholder="maya@taskflow.io, sam@taskflow.io" />
        </div>
        <div id="pf-error" class="form-error hidden"></div>
      </div>
      <div class="modal-footer">
        <button type="button" class="btn btn-secondary" id="m-cancel">Cancel</button>
        <button type="submit" class="btn btn-primary">Create project</button>
      </div>
    </form>
  `);

  document.getElementById('m-close').onclick = closeModal;
  document.getElementById('m-cancel').onclick = closeModal;
  document.querySelectorAll('.color-swatch').forEach((btn) => {
    btn.onclick = () => {
      document.querySelectorAll('.color-swatch').forEach((b) => b.classList.remove('selected'));
      btn.classList.add('selected');
      selectedColor = btn.dataset.color;
    };
  });

  document.getElementById('project-form').onsubmit = async (e) => {
    e.preventDefault();
    const errEl = document.getElementById('pf-error');
    errEl.classList.add('hidden');
    const name = document.getElementById('pf-name').value.trim();
    const description = document.getElementById('pf-desc').value.trim();
    const memberEmails = document
      .getElementById('pf-members')
      .value.split(',')
      .map((s) => s.trim())
      .filter(Boolean);

    try {
      const { project } = await api('/api/projects', {
        method: 'POST',
        body: { name, description, color: selectedColor, memberEmails },
      });
      closeModal();
      toast(`Created "${project.name}"`, 'success');
      onCreated(project);
    } catch (err) {
      errEl.textContent = err.message;
      errEl.classList.remove('hidden');
    }
  };
}

export function showProjectSettingsModal({ project, onUpdated, onDeleted }) {
  const isOwner = project.my_role === 'owner';
  let selectedColor = project.color;
  openModal(`
    <div class="modal-header">
      <h3>Project Settings</h3>
      <button class="icon-btn-sm" id="m-close" aria-label="Close">✕</button>
    </div>
    <form id="proj-settings-form">
      <div class="modal-body">
        <div class="field">
          <label for="ps-name">Project name</label>
          <input id="ps-name" type="text" value="${escapeHtml(project.name)}" ${isOwner ? '' : 'disabled'} required minlength="2" maxlength="80" />
        </div>
        <div class="field">
          <label for="ps-desc">Description</label>
          <textarea id="ps-desc" ${isOwner ? '' : 'disabled'}>${escapeHtml(project.description || '')}</textarea>
        </div>
        <div class="field">
          <label>Color</label>
          <div class="color-swatches">
            ${PROJECT_COLORS.map(
              (c) =>
                `<button type="button" class="color-swatch ${c === selectedColor ? 'selected' : ''}" data-color="${c}" style="background:${c}" ${isOwner ? '' : 'disabled'}></button>`
            ).join('')}
          </div>
        </div>
        ${!isOwner ? '<p class="muted" style="font-size:12px">Only the project owner can modify or delete this project.</p>' : ''}
        <div id="ps-error" class="form-error hidden"></div>
      </div>
      <div class="modal-footer spread">
        <div>
          ${isOwner ? '<button type="button" class="btn btn-danger-ghost" id="ps-delete">Delete project</button>' : ''}
        </div>
        <div style="display:flex;gap:8px">
          <button type="button" class="btn btn-secondary" id="m-cancel">Close</button>
          ${isOwner ? '<button type="submit" class="btn btn-primary">Save changes</button>' : ''}
        </div>
      </div>
    </form>
  `);

  document.getElementById('m-close').onclick = closeModal;
  document.getElementById('m-cancel').onclick = closeModal;
  document.querySelectorAll('.color-swatch').forEach((btn) => {
    btn.onclick = () => {
      if (!isOwner) return;
      document.querySelectorAll('.color-swatch').forEach((b) => b.classList.remove('selected'));
      btn.classList.add('selected');
      selectedColor = btn.dataset.color;
    };
  });

  if (isOwner) {
    document.getElementById('ps-delete').onclick = async () => {
      if (!confirm(`Delete "${project.name}" and all its tasks? This cannot be undone.`)) return;
      try {
        await api(`/api/projects/${project.id}`, { method: 'DELETE' });
        closeModal();
        toast('Project deleted', 'info');
        onDeleted(project.id);
      } catch (err) {
        const errEl = document.getElementById('ps-error');
        errEl.textContent = err.message;
        errEl.classList.remove('hidden');
      }
    };

    document.getElementById('proj-settings-form').onsubmit = async (e) => {
      e.preventDefault();
      try {
        const { project: updated } = await api(`/api/projects/${project.id}`, {
          method: 'PATCH',
          body: {
            name: document.getElementById('ps-name').value.trim(),
            description: document.getElementById('ps-desc').value.trim(),
            color: selectedColor,
          },
        });
        closeModal();
        toast('Project updated', 'success');
        onUpdated(updated);
      } catch (err) {
        const errEl = document.getElementById('ps-error');
        errEl.textContent = err.message;
        errEl.classList.remove('hidden');
      }
    };
  }
}

export async function showMembersModal({ project, currentUser, onChanged }) {
  let allUsers = [];
  try {
    const res = await api('/api/users');
    allUsers = res.users || [];
  } catch {
    allUsers = [];
  }

  const render = (proj) => {
    const isOwner = proj.my_role === 'owner';
    const memberIds = new Set(proj.members.map((m) => m.id));
    const suggestions = allUsers.filter((u) => !memberIds.has(u.id)).slice(0, 6);

    openModal(`
      <div class="modal-header">
        <h3>Team Members · ${escapeHtml(proj.name)}</h3>
        <button class="icon-btn-sm" id="m-close" aria-label="Close">✕</button>
      </div>
      <div class="modal-body">
        <form id="invite-form" class="add-member-row">
          <input id="invite-email" type="email" placeholder="Add member by email..." required />
          <button type="submit" class="btn btn-primary btn-sm">Add</button>
        </form>
        ${
          suggestions.length
            ? `<div class="user-suggestions">
                <span class="muted" style="font-size:11.5px;align-self:center">Suggestions:</span>
                ${suggestions
                  .map(
                    (u) =>
                      `<button type="button" class="suggestion-chip" data-add-email="${escapeHtml(u.email)}">+ ${escapeHtml(u.name)}</button>`
                  )
                  .join('')}
              </div>`
            : ''
        }
        <div id="invite-error" class="form-error hidden" style="margin-top:10px"></div>

        <div class="member-list">
          ${proj.members
            .map(
              (m) => `
            <div class="member-row">
              <div class="member-info">
                ${renderAvatar(m.name, m.avatar_color)}
                <div>
                  <div style="font-weight:600;font-size:13px">${escapeHtml(m.name)} ${m.id === currentUser.id ? '<span class="muted">(you)</span>' : ''}</div>
                  <div class="muted" style="font-size:11.5px">${escapeHtml(m.email)}</div>
                </div>
              </div>
              <div style="display:flex;align-items:center;gap:8px">
                <span class="role-tag">${escapeHtml(m.role)}</span>
                ${
                  m.role !== 'owner' && (isOwner || m.id === currentUser.id)
                    ? `<button class="btn btn-danger-ghost btn-sm" data-remove-uid="${m.id}">Remove</button>`
                    : ''
                }
              </div>
            </div>`
            )
            .join('')}
        </div>
      </div>
      <div class="modal-footer">
        <button class="btn btn-secondary" id="m-done">Done</button>
      </div>
    `);

    document.getElementById('m-close').onclick = closeModal;
    document.getElementById('m-done').onclick = closeModal;

    const addByEmail = async (email) => {
      const errEl = document.getElementById('invite-error');
      errEl.classList.add('hidden');
      try {
        const { project: updated } = await api(`/api/projects/${proj.id}/members`, {
          method: 'POST',
          body: { email },
        });
        toast('Member added to project', 'success');
        onChanged(updated);
        render(updated);
      } catch (err) {
        errEl.textContent = err.message;
        errEl.classList.remove('hidden');
      }
    };

    document.getElementById('invite-form').onsubmit = (e) => {
      e.preventDefault();
      addByEmail(document.getElementById('invite-email').value.trim());
    };
    document.querySelectorAll('[data-add-email]').forEach((btn) => {
      btn.onclick = () => addByEmail(btn.dataset.addEmail);
    });
    document.querySelectorAll('[data-remove-uid]').forEach((btn) => {
      btn.onclick = async () => {
        const uid = Number(btn.dataset.removeUid);
        try {
          await api(`/api/projects/${proj.id}/members/${uid}`, { method: 'DELETE' });
          const next = { ...proj, members: proj.members.filter((m) => m.id !== uid) };
          toast('Member removed', 'info');
          onChanged(next);
          if (uid === currentUser.id) {
            closeModal();
          } else {
            render(next);
          }
        } catch (err) {
          toast(err.message, 'error');
        }
      };
    });
  };

  render(project);
}

export function showAddColumnModal({ projectId, onCreated }) {
  openModal(`
    <div class="modal-header">
      <h3>Add Column</h3>
      <button class="icon-btn-sm" id="m-close">✕</button>
    </div>
    <form id="col-form">
      <div class="modal-body">
        <div class="field">
          <label for="col-title">Column title</label>
          <input id="col-title" type="text" placeholder="e.g. Blocked, QA Testing" required maxlength="40" autofocus />
        </div>
        <div id="col-error" class="form-error hidden"></div>
      </div>
      <div class="modal-footer">
        <button type="button" class="btn btn-secondary" id="m-cancel">Cancel</button>
        <button type="submit" class="btn btn-primary">Add column</button>
      </div>
    </form>
  `);
  document.getElementById('m-close').onclick = closeModal;
  document.getElementById('m-cancel').onclick = closeModal;
  document.getElementById('col-form').onsubmit = async (e) => {
    e.preventDefault();
    try {
      const { list } = await api(`/api/projects/${projectId}/lists`, {
        method: 'POST',
        body: { title: document.getElementById('col-title').value.trim() },
      });
      closeModal();
      onCreated(list);
    } catch (err) {
      const errEl = document.getElementById('col-error');
      errEl.textContent = err.message;
      errEl.classList.remove('hidden');
    }
  };
}

export function showCreateTaskModal({ project, lists, defaultListId, onCreated }) {
  const initialListId = defaultListId || (lists[0] && lists[0].id);
  openModal(`
    <div class="modal-header">
      <h3>New Task</h3>
      <button class="icon-btn-sm" id="m-close">✕</button>
    </div>
    <form id="task-form">
      <div class="modal-body">
        <div class="field">
          <label for="tf-title">Task title</label>
          <input id="tf-title" type="text" placeholder="What needs to be done?" required maxlength="140" autofocus />
        </div>
        <div class="field">
          <label for="tf-desc">Description</label>
          <textarea id="tf-desc" placeholder="Add context, links, or acceptance criteria..."></textarea>
        </div>
        <div class="field-row">
          <div class="field">
            <label for="tf-list">Column</label>
            <select id="tf-list">
              ${lists.map((l) => `<option value="${l.id}" ${l.id === initialListId ? 'selected' : ''}>${escapeHtml(l.title)}</option>`).join('')}
            </select>
          </div>
          <div class="field">
            <label for="tf-priority">Priority</label>
            <select id="tf-priority">
              <option value="low">Low</option>
              <option value="medium" selected>Medium</option>
              <option value="high">High</option>
              <option value="urgent">Urgent</option>
            </select>
          </div>
        </div>
        <div class="field-row">
          <div class="field">
            <label for="tf-assignee">Assign to</label>
            <select id="tf-assignee">
              <option value="">Unassigned</option>
              ${project.members.map((m) => `<option value="${m.id}">${escapeHtml(m.name)}</option>`).join('')}
            </select>
          </div>
          <div class="field">
            <label for="tf-due">Due date</label>
            <input id="tf-due" type="date" />
          </div>
        </div>
        <div id="tf-error" class="form-error hidden"></div>
      </div>
      <div class="modal-footer">
        <button type="button" class="btn btn-secondary" id="m-cancel">Cancel</button>
        <button type="submit" class="btn btn-primary">Create task</button>
      </div>
    </form>
  `);

  document.getElementById('m-close').onclick = closeModal;
  document.getElementById('m-cancel').onclick = closeModal;
  document.getElementById('task-form').onsubmit = async (e) => {
    e.preventDefault();
    const errEl = document.getElementById('tf-error');
    errEl.classList.add('hidden');
    const assigneeVal = document.getElementById('tf-assignee').value;
    try {
      const { task } = await api(`/api/projects/${project.id}/tasks`, {
        method: 'POST',
        body: {
          title: document.getElementById('tf-title').value.trim(),
          description: document.getElementById('tf-desc').value.trim(),
          list_id: Number(document.getElementById('tf-list').value),
          priority: document.getElementById('tf-priority').value,
          assignee_id: assigneeVal ? Number(assigneeVal) : null,
          due_date: document.getElementById('tf-due').value || null,
        },
      });
      closeModal();
      toast('Task created', 'success');
      onCreated(task);
    } catch (err) {
      errEl.textContent = err.message;
      errEl.classList.remove('hidden');
    }
  };
}

export async function showTaskDetailModal({
  taskId,
  project,
  lists,
  currentUser,
  onUpdated,
  onDeleted,
  onOpenModalChange,
}) {
  let data;
  try {
    data = await api(`/api/tasks/${taskId}`);
  } catch (err) {
    toast(err.message, 'error');
    return;
  }

  let { task, comments } = data;
  onOpenModalChange(taskId);

  const renderComments = () => {
    const listEl = document.getElementById('comment-list');
    if (!listEl) return;
    if (!comments.length) {
      listEl.innerHTML = '<div class="muted" style="font-size:12.5px;padding:6px 0">No comments yet. Start the conversation below!</div>';
      return;
    }
    listEl.innerHTML = comments
      .map(
        (cm) => `
        <div class="comment-item" data-comment-id="${cm.id}">
          ${renderAvatar(cm.user_name, cm.user_color, 'sm')}
          <div class="comment-bubble">
            <div class="comment-meta">
              <div>
                <span class="comment-author">${escapeHtml(cm.user_name)}</span>
                <span class="comment-time"> · ${escapeHtml(timeAgo(cm.created_at))}</span>
              </div>
              ${cm.user_id === currentUser.id ? `<button class="link-btn" style="color:var(--danger)" data-del-comment="${cm.id}">Delete</button>` : ''}
            </div>
            <div class="comment-text">${escapeHtml(cm.body)}</div>
          </div>
        </div>
      `
      )
      .join('');

    listEl.querySelectorAll('[data-del-comment]').forEach((btn) => {
      btn.onclick = async () => {
        const cid = Number(btn.dataset.delComment);
        try {
          await api(`/api/comments/${cid}`, { method: 'DELETE' });
          comments = comments.filter((c) => c.id !== cid);
          renderComments();
        } catch (err) {
          toast(err.message, 'error');
        }
      };
    });
    listEl.scrollTop = listEl.scrollHeight;
  };

  openModal(
    `
    <div class="modal-header">
      <div style="display:flex;align-items:center;gap:8px;min-width:0;flex:1">
        <span class="priority-pill priority-${escapeHtml(task.priority)}" id="td-prio-pill">${escapeHtml(task.priority)}</span>
        <span class="muted" style="font-size:12px">Task #${task.id}</span>
      </div>
      <button class="icon-btn-sm" id="m-close" aria-label="Close">✕</button>
    </div>
    <div class="modal-body">
      <div class="task-detail-grid">
        <div>
          <input id="td-title" class="task-title-input" value="${escapeHtml(task.title)}" maxlength="140" />
          <div class="field" style="margin-top:10px">
            <label for="td-desc">Description</label>
            <textarea id="td-desc" rows="4" placeholder="Add a more detailed description...">${escapeHtml(task.description || '')}</textarea>
          </div>
          <div style="display:flex;justify-content:flex-end;margin-top:6px">
            <button id="td-save-btn" class="btn btn-primary btn-sm">Save changes</button>
          </div>

          <section class="comments-section">
            <h4>Comments (<span id="td-comment-count">${comments.length}</span>)</h4>
            <div id="comment-list" class="comment-list"></div>
            <form id="comment-form" class="comment-form">
              <textarea id="comment-input" placeholder="Write a comment... (Ctrl+Enter to send)" required maxlength="2000"></textarea>
              <div class="comment-form-actions">
                <span class="muted" style="font-size:11.5px">Live updates enabled</span>
                <button type="submit" class="btn btn-primary btn-sm">Send comment</button>
              </div>
            </form>
          </section>
        </div>

        <aside class="task-detail-side">
          <div class="field">
            <label for="td-list">Status / Column</label>
            <select id="td-list">
              ${lists.map((l) => `<option value="${l.id}" ${l.id === task.list_id ? 'selected' : ''}>${escapeHtml(l.title)}</option>`).join('')}
            </select>
          </div>
          <div class="field">
            <label for="td-priority">Priority</label>
            <select id="td-priority">
              ${['low', 'medium', 'high', 'urgent']
                .map((p) => `<option value="${p}" ${p === task.priority ? 'selected' : ''}>${p[0].toUpperCase() + p.slice(1)}</option>`)
                .join('')}
            </select>
          </div>
          <div class="field">
            <label for="td-assignee">Assignee</label>
            <select id="td-assignee">
              <option value="">Unassigned</option>
              ${project.members
                .map((m) => `<option value="${m.id}" ${m.id === task.assignee_id ? 'selected' : ''}>${escapeHtml(m.name)}</option>`)
                .join('')}
            </select>
          </div>
          <div class="field">
            <label for="td-due">Due date</label>
            <input id="td-due" type="date" value="${escapeHtml(task.due_date || '')}" />
          </div>
          <div class="muted" style="font-size:11.5px;margin-top:12px;border-top:1px solid var(--border);padding-top:10px">
            Created by <strong>${escapeHtml(task.creator_name || 'Unknown')}</strong><br />
            ${escapeHtml(timeAgo(task.created_at))}
          </div>
          <button id="td-delete-btn" class="btn btn-danger-ghost btn-sm" style="width:100%;margin-top:12px">Delete task</button>
        </aside>
      </div>
    </div>
  `,
    {
      wide: true,
      onClose: () => onOpenModalChange(null),
    }
  );

  renderComments();

  // Provide live hooks for incoming WebSocket events
  window.__activeTaskModal = {
    taskId,
    addComment(comment) {
      if (comments.some((c) => c.id === comment.id)) return;
      comments.push(comment);
      const cnt = document.getElementById('td-comment-count');
      if (cnt) cnt.textContent = String(comments.length);
      renderComments();
    },
    removeComment(commentId) {
      comments = comments.filter((c) => c.id !== commentId);
      const cnt = document.getElementById('td-comment-count');
      if (cnt) cnt.textContent = String(comments.length);
      renderComments();
    },
    syncTask(updated) {
      task = updated;
      const t = document.getElementById('td-title');
      if (t && document.activeElement !== t) t.value = updated.title;
      const d = document.getElementById('td-desc');
      if (d && document.activeElement !== d) d.value = updated.description || '';
      const l = document.getElementById('td-list');
      if (l) l.value = String(updated.list_id);
      const p = document.getElementById('td-priority');
      if (p) p.value = updated.priority;
      const pill = document.getElementById('td-prio-pill');
      if (pill) {
        pill.className = `priority-pill priority-${updated.priority}`;
        pill.textContent = updated.priority;
      }
      const a = document.getElementById('td-assignee');
      if (a) a.value = updated.assignee_id ? String(updated.assignee_id) : '';
      const due = document.getElementById('td-due');
      if (due) due.value = updated.due_date || '';
    },
  };

  const cleanupAndClose = () => {
    window.__activeTaskModal = null;
    closeModal();
  };
  document.getElementById('m-close').onclick = cleanupAndClose;

  const saveFields = async (patch, showMsg = true) => {
    try {
      const { task: updated } = await api(`/api/tasks/${taskId}`, {
        method: 'PATCH',
        body: patch,
      });
      task = updated;
      const pill = document.getElementById('td-prio-pill');
      if (pill) {
        pill.className = `priority-pill priority-${updated.priority}`;
        pill.textContent = updated.priority;
      }
      if (showMsg) toast('Task saved', 'success');
      onUpdated(updated);
    } catch (err) {
      toast(err.message, 'error');
    }
  };

  document.getElementById('td-save-btn').onclick = () => {
    saveFields({
      title: document.getElementById('td-title').value.trim(),
      description: document.getElementById('td-desc').value.trim(),
    });
  };
  document.getElementById('td-list').onchange = (e) => saveFields({ list_id: Number(e.target.value) }, false);
  document.getElementById('td-priority').onchange = (e) => saveFields({ priority: e.target.value }, false);
  document.getElementById('td-assignee').onchange = (e) =>
    saveFields({ assignee_id: e.target.value ? Number(e.target.value) : null }, false);
  document.getElementById('td-due').onchange = (e) => saveFields({ due_date: e.target.value || null }, false);

  document.getElementById('td-delete-btn').onclick = async () => {
    if (!confirm('Delete this task?')) return;
    try {
      await api(`/api/tasks/${taskId}`, { method: 'DELETE' });
      cleanupAndClose();
      toast('Task deleted', 'info');
      onDeleted(taskId);
    } catch (err) {
      toast(err.message, 'error');
    }
  };

  const commentInput = document.getElementById('comment-input');
  const submitComment = async () => {
    const body = commentInput.value.trim();
    if (!body) return;
    try {
      const { comment } = await api(`/api/tasks/${taskId}/comments`, {
        method: 'POST',
        body: { body },
      });
      commentInput.value = '';
      if (!comments.some((c) => c.id === comment.id)) {
        comments.push(comment);
      }
      const cnt = document.getElementById('td-comment-count');
      if (cnt) cnt.textContent = String(comments.length);
      renderComments();
    } catch (err) {
      toast(err.message, 'error');
    }
  };

  document.getElementById('comment-form').onsubmit = (e) => {
    e.preventDefault();
    submitComment();
  };
  commentInput.addEventListener('keydown', (e) => {
    if ((e.ctrlKey || e.metaKey) && e.key === 'Enter') {
      e.preventDefault();
      submitComment();
    }
  });
}
