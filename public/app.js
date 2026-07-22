'use strict';

const $ = (sel) => document.querySelector(sel);
const money = (n) => '₪' + Number(n).toLocaleString('he-IL', { minimumFractionDigits: 0, maximumFractionDigits: 2 });
function moneyShort(n) {
  if (Math.abs(n) >= 10000) return '₪' + (n / 1000).toLocaleString('he-IL', { maximumFractionDigits: 1 }) + 'K';
  return money(n);
}

const USER_COLORS = { 1: '#4d5c38', 2: '#b5894a' };
const CAT_PALETTE = ['#3d4a2c', '#8b9a5b', '#b5894a', '#6b8e7a', '#c0603f', '#a6a15c', '#7c6a9c', '#9b9684'];
const userColor = (id) => USER_COLORS[id] || '#8b9a5b';

const state = {
  activeUserId: Number(localStorage.getItem('activeUserId')) || 1,
  selectedWeek: '',
  data: null,
  catColors: {},
};

// ----- API -----
async function api(path, options) {
  const res = await fetch(path, { headers: { 'Content-Type': 'application/json' }, ...options });
  const body = res.status === 204 ? {} : await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(body.error || 'שגיאת שרת');
  return body;
}

async function loadState() {
  const week = state.selectedWeek ? `?week=${state.selectedWeek}` : '';
  state.data = await api(`/api/state${week}`);
  // מיפוי צבע קבוע לכל קטגוריה, לפי סדר הפילוח (עקבי עם הדונאט)
  state.catColors = {};
  state.data.byCategory.forEach((c, i) => (state.catColors[c.name] = CAT_PALETTE[i % CAT_PALETTE.length]));
  render();
}

// ----- תצוגה ראשית -----
function render() {
  const d = state.data;
  if (!d) return;

  $('#week-pill').innerHTML = `${formatDate(d.week.start)} – ${formatDate(d.week.end)}<br>${d.week.isCurrent ? 'השבוע הנוכחי' : 'שבוע קודם'}`;

  // Hero
  $('#hh-remaining').textContent = money(d.household.remaining);
  $('#hh-spent').textContent = money(d.household.spent);
  $('#hh-budget').textContent = money(d.household.budget);
  const pct = d.household.budget > 0 ? (d.household.spent / d.household.budget) * 100 : 0;
  const bar = $('#hh-bar');
  bar.style.width = Math.min(pct, 100) + '%';
  bar.className = 'bar-fill' + (pct >= 100 ? ' over' : pct >= 80 ? ' warn' : '');

  renderUsers(d.users);
  renderUserTabs(d.users);
  renderCategories(d.categories);
  renderTrend(d.trend);
  renderDonut(d.byCategory);
  renderExpenses(d.expenses, d.week.isCurrent);
  renderWeekSelect(d.weeks, d.week.start);
  renderSettings(d.users);
  $('#report-html').href = `/api/report.html?week=${d.week.start}`;
  $('#report-csv').href = `/api/report.csv?week=${d.week.start}`;
  toggleWriteControls(d.week.isCurrent);
}

function renderUsers(users) {
  $('#users').innerHTML = users
    .map((u) => {
      const c = userColor(u.id);
      return `
      <div class="user-card" style="--accent:${c}">
        <div class="u-head">
          <span class="avatar" style="background:${c}">${initials(u.name)}</span>
          <span class="u-name">${esc(u.name)}</span>
          <span class="live" title="בזמן אמת"></span>
        </div>
        <div class="u-remaining ${u.remaining < 0 ? 'neg' : ''}">${money(u.remaining)}</div>
        <div class="u-sub">הוצא ${money(u.spent)} · מתוך ${money(u.weekly_budget)}</div>
      </div>`;
    })
    .join('');
}

function renderUserTabs(users) {
  if (!users.some((u) => u.id === state.activeUserId)) state.activeUserId = users[0]?.id;
  $('#user-tabs').innerHTML = users
    .map((u) => `<button type="button" class="tab ${u.id === state.activeUserId ? 'active' : ''}" data-id="${u.id}">${esc(u.name)}</button>`)
    .join('');
}

function renderCategories(categories) {
  const sel = $('#category');
  const prev = sel.value;
  sel.innerHTML = categories.map((c) => `<option value="${c.id}">${esc(c.name)}</option>`).join('');
  if (prev && categories.some((c) => String(c.id) === prev)) sel.value = prev;
}

function renderExpenses(expenses, canDelete) {
  $('#empty-expenses').hidden = expenses.length > 0;
  $('#expenses-list').innerHTML = expenses
    .map((e) => {
      const col = state.catColors[e.category_name] || '#9b9684';
      return `
      <div class="exp-row">
        <span class="cat-icon" style="background:${col}">${initials(e.category_name)}</span>
        <div class="exp-mid">
          <div class="exp-cat">${esc(e.category_name)}</div>
          <div class="exp-meta">${esc(e.user_name)} · ${formatDateTime(e.created_at)}${e.note ? ' · ' + esc(e.note) : ''}</div>
        </div>
        <span class="exp-amount">${money(e.amount)}</span>
        ${canDelete ? `<button class="del" title="מחיקה" data-del="${e.id}">🗑</button>` : ''}
      </div>`;
    })
    .join('');
}

function renderWeekSelect(weeks, current) {
  $('#week-select').innerHTML = weeks
    .map((w, i) => `<option value="${w}" ${w === current ? 'selected' : ''}>${i === 0 ? formatDate(w) + ' (נוכחי)' : formatDate(w)}</option>`)
    .join('');
}

function renderSettings(users) {
  $('#users-settings').innerHTML = users
    .map((u) => `
      <div class="settings-user" data-user="${u.id}">
        <label class="f-name">שם<input type="text" maxlength="40" value="${esc(u.name)}" data-name /></label>
        <label class="f-budget">תקציב שבועי<input type="number" min="0" step="0.01" value="${u.weekly_budget}" data-budget /></label>
        <button type="button" class="btn-primary" data-save>שמור</button>
      </div>`)
    .join('');
}

// ----- גרף מגמה (SVG) -----
function renderTrend(points) {
  const host = $('#trend-chart');
  const hasData = points.some((p) => p.total > 0);
  if (!hasData) {
    host.innerHTML = '<div class="chart-empty">אין עדיין נתונים להצגת מגמה</div>';
    return;
  }
  const W = 320, H = 120, pad = 14, top = 26, bottom = 26;
  const max = Math.max(...points.map((p) => p.total), 1);
  const n = points.length;
  const x = (i) => pad + (i * (W - 2 * pad)) / (n - 1);
  const y = (v) => H - bottom - (v / max) * (H - bottom - top);

  const linePath = points.map((p, i) => `${i ? 'L' : 'M'}${x(i).toFixed(1)},${y(p.total).toFixed(1)}`).join(' ');
  const areaPath = `M${x(0).toFixed(1)},${(H - bottom).toFixed(1)} ` +
    points.map((p, i) => `L${x(i).toFixed(1)},${y(p.total).toFixed(1)}`).join(' ') +
    ` L${x(n - 1).toFixed(1)},${(H - bottom).toFixed(1)} Z`;
  const last = points[n - 1];

  const labels = points
    .map((p, i) => (i % 2 === 0 || i === n - 1 ? `<text x="${x(i).toFixed(1)}" y="${H - 8}" text-anchor="middle" font-size="9" fill="#9b9684">${formatDate(p.week)}</text>` : ''))
    .join('');

  host.innerHTML = `
    <svg viewBox="0 0 ${W} ${H}" preserveAspectRatio="xMidYMid meet" role="img" aria-label="מגמת הוצאות שבועית">
      <defs><linearGradient id="area" x1="0" y1="0" x2="0" y2="1">
        <stop offset="0%" stop-color="#8b9a5b" stop-opacity="0.35"/>
        <stop offset="100%" stop-color="#8b9a5b" stop-opacity="0"/>
      </linearGradient></defs>
      <path d="${areaPath}" fill="url(#area)"/>
      <path d="${linePath}" fill="none" stroke="#3d4a2c" stroke-width="2.5" stroke-linejoin="round" stroke-linecap="round"/>
      <circle cx="${x(n - 1).toFixed(1)}" cy="${y(last.total).toFixed(1)}" r="4.5" fill="#3d4a2c" stroke="#fbf9f3" stroke-width="2"/>
      <text x="${x(n - 1).toFixed(1)}" y="${(y(last.total) - 9).toFixed(1)}" text-anchor="middle" font-size="10" font-weight="700" fill="#3d4a2c">${moneyShort(last.total)}</text>
      ${labels}
    </svg>`;
}

// ----- גרף דונאט (SVG) -----
function renderDonut(byCategory) {
  const host = $('#donut-wrap');
  const total = byCategory.reduce((s, c) => s + c.amount, 0);
  if (total <= 0) {
    host.innerHTML = '<div class="chart-empty">אין הוצאות להצגה השבוע</div>';
    return;
  }
  const size = 132, sw = 22, r = (size - sw) / 2, cx = size / 2, C = 2 * Math.PI * r;
  let acc = 0;
  const arcs = byCategory
    .map((c) => {
      const frac = c.amount / total;
      const len = frac * C;
      const rot = (acc / total) * 360 - 90;
      acc += c.amount;
      const col = state.catColors[c.name] || '#9b9684';
      return `<circle r="${r}" cx="${cx}" cy="${cx}" fill="none" stroke="${col}" stroke-width="${sw}" stroke-dasharray="${len.toFixed(2)} ${(C - len).toFixed(2)}" transform="rotate(${rot.toFixed(2)} ${cx} ${cx})"/>`;
    })
    .join('');

  const legend = byCategory
    .map((c) => {
      const col = state.catColors[c.name] || '#9b9684';
      const pct = Math.round((c.amount / total) * 100);
      return `<div class="legend-item"><span class="dot" style="background:${col}"></span><span class="lg-name">${esc(c.name)}</span><span class="lg-val">${money(c.amount)} · ${pct}%</span></div>`;
    })
    .join('');

  host.innerHTML = `
    <svg width="${size}" height="${size}" viewBox="0 0 ${size} ${size}" role="img" aria-label="פילוח הוצאות לפי קטגוריה">
      <circle r="${r}" cx="${cx}" cy="${cx}" fill="none" stroke="var(--line)" stroke-width="${sw}"/>
      ${arcs}
      <text x="${cx}" y="${cx - 4}" text-anchor="middle" font-size="10" fill="#9b9684">סה״כ</text>
      <text x="${cx}" y="${cx + 13}" text-anchor="middle" font-size="15" font-weight="800" fill="#2c3220">${moneyShort(total)}</text>
    </svg>
    <div class="legend">${legend}</div>`;
}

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
    toast('ההוצאה נוספה ✓');
    loadState();
  } catch (ex) {
    err.textContent = ex.message;
    err.hidden = false;
  }
});

$('#expenses-list').addEventListener('click', async (e) => {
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
    toast('הקטגוריה נוספה ✓');
    loadState();
  } catch (ex) {
    err.textContent = ex.message;
    err.hidden = false;
  }
});

// שמירת שם + תקציב של משתמש
$('#users-settings').addEventListener('click', async (e) => {
  if (!('save' in e.target.dataset)) return;
  const row = e.target.closest('.settings-user');
  const id = row.dataset.user;
  try {
    await api(`/api/users/${id}`, {
      method: 'PUT',
      body: JSON.stringify({
        name: row.querySelector('[data-name]').value,
        weekly_budget: row.querySelector('[data-budget]').value,
      }),
    });
    toast('הפרטים עודכנו ✓');
    loadState();
  } catch (ex) {
    toast(ex.message);
  }
});

$('#week-select').addEventListener('change', (e) => {
  state.selectedWeek = e.target.selectedIndex === 0 ? '' : e.target.value;
  loadState();
});

// ----- ניווט תחתון -----
const navButtons = document.querySelectorAll('.bottom-nav button');
navButtons.forEach((btn) =>
  btn.addEventListener('click', () => {
    const target = document.getElementById(btn.dataset.goto);
    if (target) target.scrollIntoView({ behavior: 'smooth', block: 'start' });
  })
);
// סימון הסקשן הפעיל בעת גלילה
if ('IntersectionObserver' in window) {
  const io = new IntersectionObserver(
    (entries) => {
      entries.forEach((en) => {
        if (!en.isIntersecting) return;
        navButtons.forEach((b) => b.classList.toggle('active', b.dataset.goto === en.target.id));
      });
    },
    { rootMargin: '-40% 0px -55% 0px' }
  );
  ['sec-overview', 'sec-stats', 'sec-add', 'sec-list', 'sec-settings'].forEach((id) => {
    const el = document.getElementById(id);
    if (el) io.observe(el);
  });
}

// ----- זמן אמת -----
function connectRealtime() {
  const es = new EventSource('/api/events');
  es.addEventListener('update', () => loadState());
  es.onerror = () => {};
}

// ----- עזרים -----
function esc(s) {
  return String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
}
function initials(name) {
  const parts = String(name || '').trim().split(/\s+/);
  return esc((parts[0]?.[0] || '') + (parts[1]?.[0] || '')) || '•';
}
function formatDate(iso) {
  return new Date(`${iso}T00:00:00`).toLocaleDateString('he-IL', { day: 'numeric', month: 'numeric' });
}
function formatDateTime(iso) {
  return new Date(iso.replace(' ', 'T') + 'Z').toLocaleString('he-IL', { day: 'numeric', month: 'numeric', hour: '2-digit', minute: '2-digit' });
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
