'use strict';

const $ = (sel) => document.querySelector(sel);
const money = (n) => '₪' + Number(n).toLocaleString('he-IL', { minimumFractionDigits: 0, maximumFractionDigits: 2 });

const state = {
  activeUserId: Number(localStorage.getItem('activeUserId')) || 1,
  selectedWeek: '', // ריק = השבוע הנוכחי
  data: null,
};

// ----- קריאות API -----
async function api(path, options) {
  const res = await fetch(path, {
    headers: { 'Content-Type': 'application/json' },
    ...options,
  });
  const body = res.status === 204 ? {} : await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(body.error || 'שגיאת שרת');
  return body;
}

async function loadState() {
  const week = state.selectedWeek ? `?week=${state.selectedWeek}` : '';
  state.data = await api(`/api/state${week}`);
  render();
}

// ----- תצוגה -----
function render() {
  const d = state.data;
  if (!d) return;

  // באנר שבוע
  $('#week-banner').textContent =
    `שבוע ${formatDate(d.week.start)} – ${formatDate(d.week.end)}` +
    (d.week.isCurrent ? ' (השבוע הנוכחי)' : ' (שבוע קודם — לקריאה בלבד)');

  // משק בית
  $('#hh-budget').textContent = money(d.household.budget);
  $('#hh-spent').textContent = money(d.household.spent);
  $('#hh-remaining').textContent = money(d.household.remaining);
  const pct = d.household.budget > 0 ? (d.household.spent / d.household.budget) * 100 : 0;
  const bar = $('#hh-bar');
  bar.style.width = Math.min(pct, 100) + '%';
  bar.className = 'bar-fill' + (pct >= 100 ? ' over' : pct >= 80 ? ' warn' : '');

  renderUsers(d.users);
  renderUserTabs(d.users);
  renderCategories(d.categories);
  renderExpenses(d.expenses, d.week.isCurrent);
  renderWeekSelect(d.weeks, d.week.start);
  renderBudgets(d.users);
  updateReportLink(d.week.start);
  toggleWriteControls(d.week.isCurrent);
}

function renderUsers(users) {
  $('#users').innerHTML = users
    .map((u) => {
      const sign = u.remaining < 0 ? 'neg' : 'pos';
      return `
        <div class="user-card" style="border-top-color:${colorFor(u.id)}">
          <h3>${esc(u.name)}<span class="live" title="מתעדכן בזמן אמת"></span></h3>
          <div class="remaining-big ${sign}">${money(u.remaining)}</div>
          <div class="sub">נותר מתוך ${money(u.weekly_budget)} · הוצא ${money(u.spent)}</div>
        </div>`;
    })
    .join('');
}

function renderUserTabs(users) {
  if (!users.some((u) => u.id === state.activeUserId)) state.activeUserId = users[0]?.id;
  $('#user-tabs').innerHTML = users
    .map(
      (u) =>
        `<button type="button" class="tab ${u.id === state.activeUserId ? 'active' : ''}" data-id="${u.id}">${esc(u.name)}</button>`
    )
    .join('');
}

function renderCategories(categories) {
  const sel = $('#category');
  const prev = sel.value;
  sel.innerHTML = categories.map((c) => `<option value="${c.id}">${esc(c.name)}</option>`).join('');
  if (prev) sel.value = prev;
}

function renderExpenses(expenses, canDelete) {
  const body = $('#expenses-body');
  $('#empty-expenses').hidden = expenses.length > 0;
  body.innerHTML = expenses
    .map(
      (e) => `
      <tr>
        <td>${formatDateTime(e.created_at)}</td>
        <td><span style="color:${colorFor(e.user_id)}">●</span> ${esc(e.user_name)}</td>
        <td>${esc(e.category_name)}</td>
        <td>${money(e.amount)}</td>
        <td>${esc(e.note) || '<span class="muted">—</span>'}</td>
        <td>${canDelete ? `<button class="del" title="מחיקה" data-del="${e.id}">🗑</button>` : ''}</td>
      </tr>`
    )
    .join('');
}

function renderWeekSelect(weeks, current) {
  const sel = $('#week-select');
  sel.innerHTML = weeks
    .map((w, i) => {
      const label = i === 0 ? `${formatDate(w)} (נוכחי)` : formatDate(w);
      return `<option value="${w}" ${w === current ? 'selected' : ''}>${label}</option>`;
    })
    .join('');
}

function renderBudgets(users) {
  $('#budgets').innerHTML = users
    .map(
      (u) => `
      <div class="budget-row">
        <span class="name">${esc(u.name)}</span>
        <label>סכום שבועי<input type="number" min="0" step="0.01" value="${u.weekly_budget}" data-budget="${u.id}" /></label>
        <button type="button" data-save-budget="${u.id}">שמור</button>
      </div>`
    )
    .join('');
}

function updateReportLink(week) {
  $('#report-link').href = `/api/report.csv?week=${week}`;
}

// חסימת עריכה בשבועות עבר (רק צפייה/דוח)
function toggleWriteControls(isCurrent) {
  $('#expense-form').querySelectorAll('input, select, button').forEach((el) => (el.disabled = !isCurrent));
  const note = $('#form-error');
  note.hidden = isCurrent;
  if (!isCurrent) note.textContent = 'הוספת הוצאות מתאפשרת רק לשבוע הנוכחי.';
}

// ----- אירועים -----
$('#user-tabs').addEventListener('click', (e) => {
  const id = e.target.dataset.id;
  if (!id) return;
  state.activeUserId = Number(id);
  localStorage.setItem('activeUserId', id);
  renderUserTabs(state.data.users);
});

$('#expense-form').addEventListener('submit', async (e) => {
  e.preventDefault();
  const err = $('#form-error');
  err.hidden = true;
  try {
    await api('/api/expenses', {
      method: 'POST',
      body: JSON.stringify({
        user_id: state.activeUserId,
        category_id: Number($('#category').value),
        amount: $('#amount').value,
        note: $('#note').value,
      }),
    });
    $('#amount').value = '';
    $('#note').value = '';
    toast('ההוצאה נוספה');
    // הנתונים יתעדכנו דרך SSE; טוענים גם ידנית ליתר ביטחון.
    loadState();
  } catch (ex) {
    err.textContent = ex.message;
    err.hidden = false;
  }
});

$('#expenses-body').addEventListener('click', async (e) => {
  const id = e.target.dataset.del;
  if (!id) return;
  if (!confirm('למחוק את ההוצאה?')) return;
  try {
    await api(`/api/expenses/${id}`, { method: 'DELETE' });
    toast('ההוצאה נמחקה');
    loadState();
  } catch (ex) {
    toast(ex.message);
  }
});

$('#category-form').addEventListener('submit', async (e) => {
  e.preventDefault();
  const err = $('#category-error');
  err.hidden = true;
  try {
    await api('/api/categories', { method: 'POST', body: JSON.stringify({ name: $('#new-category').value }) });
    $('#new-category').value = '';
    toast('הקטגוריה נוספה');
    loadState();
  } catch (ex) {
    err.textContent = ex.message;
    err.hidden = false;
  }
});

$('#budgets').addEventListener('click', async (e) => {
  const id = e.target.dataset.saveBudget;
  if (!id) return;
  const input = document.querySelector(`input[data-budget="${id}"]`);
  try {
    await api(`/api/users/${id}`, { method: 'PUT', body: JSON.stringify({ weekly_budget: input.value }) });
    toast('התקציב עודכן');
    loadState();
  } catch (ex) {
    toast(ex.message);
  }
});

$('#week-select').addEventListener('change', (e) => {
  const val = e.target.value;
  state.selectedWeek = e.target.selectedIndex === 0 ? '' : val;
  loadState();
});

// ----- זמן אמת -----
function connectRealtime() {
  const es = new EventSource('/api/events');
  es.addEventListener('update', () => loadState());
  es.onerror = () => {}; // EventSource מתחבר מחדש אוטומטית
}

// ----- עזרים -----
const COLORS = { 1: '#2563eb', 2: '#db2777' };
const colorFor = (id) => COLORS[id] || '#6b7280';

function esc(s) {
  return String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
}
function formatDate(iso) {
  return new Date(`${iso}T00:00:00`).toLocaleDateString('he-IL', { day: 'numeric', month: 'numeric' });
}
function formatDateTime(iso) {
  const d = new Date(iso.replace(' ', 'T') + 'Z');
  return d.toLocaleString('he-IL', { day: 'numeric', month: 'numeric', hour: '2-digit', minute: '2-digit' });
}
let toastTimer;
function toast(msg) {
  const t = $('#toast');
  t.textContent = msg;
  t.hidden = false;
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => (t.hidden = true), 2500);
}

// ----- אתחול -----
loadState().catch((e) => toast(e.message));
connectRealtime();
