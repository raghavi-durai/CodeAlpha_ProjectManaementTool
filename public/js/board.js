import { escapeHtml, renderAvatar, formatDueDate } from './ui.js';

let draggedTaskId = null;

export function renderBoard({
  lists,
  tasks,
  filters,
  currentUserId,
  onOpenTask,
  onCreateTaskInList,
  onDeleteList,
  onMoveTask,
}) {
  const container = document.getElementById('columns-container');
  const q = (filters.search || '').trim().toLowerCase();

  const matchesFilter = (t) => {
    if (q) {
      const hay = `${t.title} ${t.description || ''} ${t.assignee_name || ''}`.toLowerCase();
      if (!hay.includes(q)) return false;
    }
    if (filters.priority && t.priority !== filters.priority) return false;
    if (filters.assigneeId && String(t.assignee_id || '') !== String(filters.assigneeId)) return false;
    if (filters.myTasks && Number(t.assignee_id) !== Number(currentUserId)) return false;
    return true;
  };

  container.innerHTML = lists
    .map((list) => {
      const listTasks = tasks
        .filter((t) => t.list_id === list.id && matchesFilter(t))
        .sort((a, b) => a.position - b.position || a.id - b.id);
      const isDoneCol = list.title.trim().toLowerCase() === 'done';

      const cardsHtml = listTasks
        .map((task) => {
          const due = !isDoneCol ? formatDueDate(task.due_date) : (task.due_date ? { label: formatDueDate(task.due_date).label, overdue: false } : null);
          return `
            <article class="task-card" draggable="true" data-task-id="${task.id}">
              <div class="task-card-top">
                <span class="priority-pill priority-${escapeHtml(task.priority)}">${escapeHtml(task.priority)}</span>
                ${due ? `<span class="due-badge ${due.overdue ? 'overdue' : ''}">${due.overdue ? 'Overdue · ' : ''}${escapeHtml(due.label)}</span>` : ''}
              </div>
              <div class="task-title">${escapeHtml(task.title)}</div>
              ${task.description ? `<div class="task-desc-preview">${escapeHtml(task.description)}</div>` : ''}
              <div class="task-card-footer">
                <div class="task-meta-group">
                  <span title="Comments">💬 ${task.comment_count || 0}</span>
                </div>
                ${task.assignee_id ? renderAvatar(task.assignee_name, task.assignee_color, 'sm') : '<span class="muted" style="font-size:11px">Unassigned</span>'}
              </div>
            </article>
          `;
        })
        .join('');

      return `
        <section class="column" data-list-id="${list.id}">
          <div class="column-header">
            <div class="column-title-wrap">
              <span class="column-title">${escapeHtml(list.title)}</span>
              <span class="column-count">${listTasks.length}</span>
            </div>
            <div class="column-actions">
              <button class="icon-btn-sm" data-add-in-list="${list.id}" title="Add task to ${escapeHtml(list.title)}">+</button>
              ${lists.length > 1 ? `<button class="icon-btn-sm" data-del-list="${list.id}" data-list-title="${escapeHtml(list.title)}" title="Delete column" style="font-size:13px">✕</button>` : ''}
            </div>
          </div>
          <div class="column-tasks" data-drop-list="${list.id}">
            ${cardsHtml}
          </div>
          <div class="column-footer">
            <button class="add-card-btn" data-add-in-list="${list.id}">+ Add task</button>
          </div>
        </section>
      `;
    })
    .join('');

  // Bind card clicks and drag start/end
  container.querySelectorAll('.task-card').forEach((card) => {
    const taskId = Number(card.dataset.taskId);
    card.addEventListener('click', (e) => {
      if (card.dataset.justDragged === '1') return;
      onOpenTask(taskId);
    });
    card.addEventListener('dragstart', (e) => {
      draggedTaskId = taskId;
      card.classList.add('dragging');
      e.dataTransfer.effectAllowed = 'move';
      e.dataTransfer.setData('text/plain', String(taskId));
    });
    card.addEventListener('dragend', () => {
      card.classList.remove('dragging');
      card.dataset.justDragged = '1';
      setTimeout(() => { card.dataset.justDragged = '0'; }, 80);
      draggedTaskId = null;
      container.querySelectorAll('.column-tasks.drag-over').forEach((el) => el.classList.remove('drag-over'));
    });
  });

  // Bind drop zones
  container.querySelectorAll('.column-tasks').forEach((zone) => {
    const listId = Number(zone.dataset.dropList);
    zone.addEventListener('dragover', (e) => {
      e.preventDefault();
      e.dataTransfer.dropEffect = 'move';
      zone.classList.add('drag-over');
    });
    zone.addEventListener('dragleave', (e) => {
      if (!zone.contains(e.relatedTarget)) zone.classList.remove('drag-over');
    });
    zone.addEventListener('drop', (e) => {
      e.preventDefault();
      zone.classList.remove('drag-over');
      const taskId = Number(e.dataTransfer.getData('text/plain') || draggedTaskId);
      if (!taskId) return;

      // Determine insertion index based on mouse Y relative to sibling cards
      const cards = [...zone.querySelectorAll('.task-card:not(.dragging)')];
      let position = cards.length;
      for (let i = 0; i < cards.length; i++) {
        const rect = cards[i].getBoundingClientRect();
        if (e.clientY < rect.top + rect.height / 2) {
          position = i;
          break;
        }
      }
      onMoveTask(taskId, listId, position);
    });
  });

  // Add task buttons
  container.querySelectorAll('[data-add-in-list]').forEach((btn) => {
    btn.addEventListener('click', () => onCreateTaskInList(Number(btn.dataset.addInList)));
  });

  // Delete column buttons
  container.querySelectorAll('[data-del-list]').forEach((btn) => {
    btn.addEventListener('click', () => {
      onDeleteList(Number(btn.dataset.delList), btn.dataset.listTitle);
    });
  });
}
