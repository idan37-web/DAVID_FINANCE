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
// ערכים מהרינדור הקודם, לצורך אנימציית ירידת הכסף וזיהוי חציית ספי התראה.
let lastShown = null;

function render() {
  const d = state.data;
  if (!d) return;
  // אנימציה רק כשצופים באותו שבוע (לא במעבר בין שבועות בארכיון)
  const prev = lastShown && lastShown.week === d.week.start ? lastShown : null;

  $('#week-pill').innerHTML = `${formatDate(d.week.start)} – ${formatDate(d.week.end)}<br>${d.week.isCurrent ? 'השבוע הנוכחי' : 'שבוע קודם'}`;

  // Hero
  animateMoney($('#hh-remaining'), prev?.hh, d.household.remaining, $('#sec-overview'));
  $('#hh-spent').textContent = money(d.household.spent);
  $('#hh-budget').textContent = money(d.household.budget);
  const pct = d.household.budget > 0 ? (d.household.spent / d.household.budget) * 100 : 0;
  const bar = $('#hh-bar');
  bar.style.width = Math.min(pct, 100) + '%';
  bar.className = 'bar-fill' + (pct >= 100 ? ' over' : pct >= 80 ? ' warn' : '');
  renderHeroAlert(pct, d.household);

  renderUsers(d.users, prev);
  renderUserTabs(d.users);
  renderCategories(d.categories);
  renderTrend(d.trend);
  renderDonut(d.byCategory);
  renderComparison(d.comparison);
  renderHistory(d.history);
  renderExpenses(d.expenses, d.week.isCurrent);
  renderWeekSelect(d.weeks, d.week.start);
  renderSettings(d.users);
  $('#carry-toggle').checked = d.settings.carry_over;
  $('#report-html').href = `/api/report.html?week=${d.week.start}`;
  $('#report-csv').href = `/api/report.csv?week=${d.week.start}`;
  toggleWriteControls(d.week.isCurrent);

  // התראות על חציית ספים (רק בשבוע הנוכחי)
  if (prev && d.week.isCurrent) checkThresholds(prev, d, pct);
  lastShown = {
    week: d.week.start,
    hh: d.household.remaining,
    hhPct: pct,
    users: Object.fromEntries(d.users.map((u) => [u.id, u.remaining])),
    userPct: Object.fromEntries(
      d.users.map((u) => [u.id, u.budget_total > 0 ? (u.spent / u.budget_total) * 100 : 0])
    ),
  };
}

function renderHeroAlert(pct, household) {
  const el = $('#hh-alert');
  if (pct >= 100) {
    el.hidden = false;
    el.className = 'hero-alert over';
    el.textContent = `🚨 חריגה מהתקציב השבועי: ${money(household.spent - household.budget)} מעבר לתקציב`;
  } else if (pct >= 80) {
    el.hidden = false;
    el.className = 'hero-alert';
    el.textContent = `⚠️ נוצלו ${Math.round(pct)}% מהתקציב — נותרו ${money(household.remaining)} לסוף השבוע`;
  } else {
    el.hidden = true;
  }
}

function renderUsers(users, prev) {
  $('#users').innerHTML = users
    .map((u) => {
      const c = userColor(u.id);
      const upct = u.budget_total > 0 ? (u.spent / u.budget_total) * 100 : 0;
      const alert =
        upct >= 100
          ? `<div class="alert-chip over">🚨 חריגה של ${money(u.spent - u.budget_total)}</div>`
          : upct >= 80
            ? `<div class="alert-chip">⚠️ נוצלו ${Math.round(upct)}% מהתקציב</div>`
            : '';
      const carryLine = u.carry
        ? `<div class="u-sub carry">${u.carry > 0 ? '+' : '−'}${money(Math.abs(u.carry))} הועברו משבוע קודם</div>`
        : '';
      return `
      <div class="user-card ${upct >= 100 ? 'over' : ''}" style="--accent:${c}">
        <div class="u-head">
          <span class="avatar" style="background:${c}">${initials(u.name)}</span>
          <span class="u-name">${esc(u.name)}</span>
          <span class="live" title="בזמן אמת"></span>
        </div>
        <div class="u-remaining ${u.remaining < 0 ? 'neg' : ''}" data-uid="${u.id}">${money(u.remaining)}</div>
        <div class="u-sub">הוצא ${money(u.spent)} · מתוך ${money(u.budget_total)}</div>
        ${carryLine}
        ${alert}
      </div>`;
    })
    .join('');

  // אנימציית שינוי היתרה בכרטיס של כל משתמש
  for (const u of users) {
    const el = document.querySelector(`.u-remaining[data-uid="${u.id}"]`);
    animateMoney(el, prev?.users?.[u.id], u.remaining, el?.closest('.user-card'));
  }
}

// ----- אנימציית כסף יורד -----
function animateMoney(el, from, to, chipHost) {
  if (!el) return;
  if (from == null || from === to) {
    el.textContent = money(to);
    return;
  }
  const dur = 900;
  const t0 = performance.now();
  const step = (t) => {
    const p = Math.min((t - t0) / dur, 1);
    const ease = 1 - Math.pow(1 - p, 3);
    el.textContent = money(from + (to - from) * ease);
    if (p < 1) requestAnimationFrame(step);
    else el.textContent = money(to);
  };
  el.textContent = money(from);
  requestAnimationFrame(step);
  if (chipHost) spawnFloatChip(chipHost, to - from);
}

// תגית מרחפת "−₪50" שעולה ונעלמת ליד הסכום שהשתנה.
function spawnFloatChip(host, delta) {
  if (!delta) return;
  const chip = document.createElement('span');
  chip.className = 'float-chip ' + (delta < 0 ? 'down' : 'up');
  chip.textContent = (delta < 0 ? '−' : '+') + money(Math.abs(delta));
  host.appendChild(chip);
  setTimeout(() => chip.remove(), 1500);
}

// התראת toast כשחוצים סף של 80% או 100% מהתקציב.
function checkThresholds(prev, d, hhPct) {
  if (prev.hhPct < 100 && hhPct >= 100) toast('🚨 משק הבית חרג מהתקציב השבועי!');
  else if (prev.hhPct < 80 && hhPct >= 80) toast('⚠️ משק הבית עבר 80% מהתקציב השבועי');
  for (const u of d.users) {
    const p = u.budget_total > 0 ? (u.spent / u.budget_total) * 100 : 0;
    const pp = prev.userPct?.[u.id];
    if (pp == null) continue;
    if (pp < 100 && p >= 100) toast(`🚨 ${u.name} בחריגה מהתקציב!`);
    else if (pp < 80 && p >= 80) toast(`⚠️ ${u.name} מעל 80% מהתקציב`);
  }
}

// ----- השוואה לשבוע הקודם -----
function renderComparison(cmp) {
  const host = $('#comparison');
  if (!cmp || (cmp.total.previous <= 0 && cmp.total.current <= 0)) {
    host.innerHTML = '<div class="chart-empty">אין עדיין נתונים להשוואה</div>';
    return;
  }
  // בתחילת שבוע חדש עוד אין הוצאות - "100% פחות" בכל קטגוריה הוא רעש חסר ערך.
  if (cmp.total.current <= 0) {
    host.innerHTML = `
      <div class="insight">
        עוד לא נרשמו הוצאות השבוע 🌱<br>
        בשבוע הקודם הוצאתם <b>${money(cmp.total.previous)}</b> — ההשוואה תופיע כאן אחרי ההוצאה הראשונה.
      </div>`;
    return;
  }

  let insight = '';
  if (cmp.total.previous > 0) {
    const p = Math.round(((cmp.total.current - cmp.total.previous) / cmp.total.previous) * 100);
    insight =
      p > 0
        ? `📈 הוצאתם <b>${p}% יותר</b> מהשבוע הקודם`
        : p < 0
          ? `📉 הוצאתם <b>${Math.abs(p)}% פחות</b> מהשבוע הקודם`
          : '⚖️ בדיוק כמו השבוע הקודם';
    const notable = cmp.categories
      .filter((c) => c.previous > 0 && c.current > 0)
      .map((c) => ({ ...c, p: (c.current - c.previous) / c.previous }))
      .sort((a, b) => Math.abs(b.p) - Math.abs(a.p))[0];
    if (notable && Math.abs(notable.p) >= 0.15) {
      insight += `<br>בולט במיוחד: <b>${Math.round(Math.abs(notable.p) * 100)}% ${notable.p > 0 ? 'יותר' : 'פחות'}</b> על ${esc(notable.name)}`;
    }
  } else {
    insight = 'אין הוצאות בשבוע הקודם להשוואה — אלה השורות של השבוע הנוכחי:';
  }

  const rows = cmp.categories
    .filter((c) => c.current > 0 || c.previous > 0)
    .map((c) => {
      let delta;
      if (c.previous > 0 && c.current > 0) {
        const p = Math.round(((c.current - c.previous) / c.previous) * 100);
        delta =
          p === 0
            ? '<span class="delta same">ללא שינוי</span>'
            : p > 0
              ? `<span class="delta up">▲ ${p}%</span>`
              : `<span class="delta down">▼ ${Math.abs(p)}%</span>`;
      } else if (c.previous === 0) {
        delta = '<span class="delta new">חדש</span>';
      } else {
        delta = '<span class="delta down">▼ 100%</span>';
      }
      return `
        <div class="cmp-row">
          <span class="lg-name">${esc(c.name)}</span>
          <span class="cmp-vals"><b>${money(c.current)}</b><span class="cmp-prev">שבוע קודם: ${money(c.previous)}</span></span>
          ${delta}
        </div>`;
    })
    .join('');

  host.innerHTML = `<div class="insight">${insight}</div>${rows}`;
}

// ----- ארכיון שבועות -----
function renderHistory(hist) {
  const host = $('#history');
  if (!hist?.length) {
    host.innerHTML = '<div class="chart-empty">עוד אין שבועות קודמים בארכיון</div>';
    return;
  }
  host.innerHTML = hist
    .map(
      (h) => `
      <div class="hist-row" data-week="${h.week}" title="לחיצה תציג את השבוע">
        <div class="hist-dates">${formatDate(h.week)} – ${formatDate(h.end)}</div>
        <div class="hist-mid"><b>${money(h.spent)}</b> מתוך ${money(h.budget)}</div>
        <span class="hist-rem ${h.remaining < 0 ? 'neg' : ''}">${h.remaining < 0 ? 'חריגה' : 'נותר'} ${money(Math.abs(h.remaining))}</span>
        <a class="hist-report" href="/api/report.html?week=${h.week}" target="_blank" rel="noopener" title="דוח מעוצב">📄</a>
      </div>`
    )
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
        <span class="cat-icon" style="background:${col}22; border-color:${col}55">${iconFor(e.category_name)}</span>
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

// ----- גרף מגמה (SVG) עם ציר Y ונגיעה להצגת סכום -----
function renderTrend(points) {
  const host = $('#trend-chart');
  const hasData = points.some((p) => p.total > 0);
  if (!hasData) {
    host.innerHTML = '<div class="chart-empty">אין עדיין נתונים להצגת מגמה</div>';
    return;
  }
  // בעברית הציר מימין לשמאל: הזמן מתקדם שמאלה, ולכן שטח לתוויות הסכום מימין.
  const W = 320, H = 140, axisW = 44, padR = 10, top = 22, bottom = 26;
  const rawMax = Math.max(...points.map((p) => p.total), 1);
  const max = niceCeil(rawMax);
  const n = points.length;
  const x = (i) => W - axisW - (i * (W - axisW - padR)) / (n - 1);
  const y = (v) => H - bottom - (v / max) * (H - bottom - top);

  const linePath = points.map((p, i) => `${i ? 'L' : 'M'}${x(i).toFixed(1)},${y(p.total).toFixed(1)}`).join(' ');
  const areaPath =
    `M${x(0).toFixed(1)},${(H - bottom).toFixed(1)} ` +
    points.map((p, i) => `L${x(i).toFixed(1)},${y(p.total).toFixed(1)}`).join(' ') +
    ` L${x(n - 1).toFixed(1)},${(H - bottom).toFixed(1)} Z`;

  // ציר Y: 3 קווי עזר עם תוויות סכום
  const ticks = [0, max / 2, max];
  const gridLines = ticks
    .map(
      (v) => `
      <line x1="${padR}" y1="${y(v).toFixed(1)}" x2="${W - axisW}" y2="${y(v).toFixed(1)}"
            stroke="#e7e3d6" stroke-width="1" ${v > 0 ? 'stroke-dasharray="3 3"' : ''}/>
      <text x="${W - axisW + 6}" y="${(y(v) + 3.5).toFixed(1)}" font-size="9" fill="#9b9684">${moneyShort(v)}</text>`
    )
    .join('');

  // נקודות אינטראקטיביות: אזור נגיעה נדיב לכל נקודה
  const dots = points
    .map(
      (p, i) => `
      <circle class="tp-hit" cx="${x(i).toFixed(1)}" cy="${y(p.total).toFixed(1)}" r="14"
              fill="transparent" data-i="${i}" data-x="${x(i).toFixed(1)}" data-y="${y(p.total).toFixed(1)}"
              data-week="${p.week}" data-total="${p.total}" style="cursor:pointer"/>
      <circle class="tp-dot" cx="${x(i).toFixed(1)}" cy="${y(p.total).toFixed(1)}" r="${i === n - 1 ? 4.5 : 3}"
              fill="${i === n - 1 ? '#3d4a2c' : '#8b9a5b'}" stroke="#fbf9f3" stroke-width="1.5" pointer-events="none"/>`
    )
    .join('');

  const labels = points
    .map((p, i) =>
      i % 2 === 0 || i === n - 1
        ? `<text x="${x(i).toFixed(1)}" y="${H - 8}" text-anchor="middle" font-size="9" fill="#9b9684">${formatDate(p.week)}</text>`
        : ''
    )
    .join('');

  host.innerHTML = `
    <svg viewBox="0 0 ${W} ${H}" preserveAspectRatio="xMidYMid meet" role="img" aria-label="מגמת הוצאות שבועית">
      <defs><linearGradient id="area" x1="0" y1="0" x2="0" y2="1">
        <stop offset="0%" stop-color="#8b9a5b" stop-opacity="0.35"/>
        <stop offset="100%" stop-color="#8b9a5b" stop-opacity="0"/>
      </linearGradient></defs>
      ${gridLines}
      <path d="${areaPath}" fill="url(#area)"/>
      <path d="${linePath}" fill="none" stroke="#3d4a2c" stroke-width="2.5" stroke-linejoin="round" stroke-linecap="round"/>
      ${dots}
      <g id="tp-tip" style="display:none" pointer-events="none">
        <rect id="tp-tip-bg" rx="6" fill="#2c3220" opacity="0.95"/>
        <text id="tp-tip-text" fill="#fbf9f3" font-size="10" font-weight="700" text-anchor="middle"></text>
      </g>
      ${labels}
    </svg>
    <div class="chart-hint">👆 געו בנקודה כדי לראות את הסכום</div>`;

  wireTrendTooltip(host, W);
}

// מעגל למספר "עגול" יפה כלפי מעלה, לציר Y קריא.
function niceCeil(v) {
  if (v <= 0) return 1;
  const mag = Math.pow(10, Math.floor(Math.log10(v)));
  return Math.ceil(v / (mag / 2)) * (mag / 2);
}

// הצגת סכום בנגיעה/מעבר עכבר על נקודה בגרף.
function wireTrendTooltip(host, W) {
  const svg = host.querySelector('svg');
  const tip = svg.querySelector('#tp-tip');
  const bg = svg.querySelector('#tp-tip-bg');
  const label = svg.querySelector('#tp-tip-text');

  const show = (hit) => {
    const cx = Number(hit.dataset.x);
    const cy = Number(hit.dataset.y);
    const text = `${money(Number(hit.dataset.total))} · ${formatDate(hit.dataset.week)}`;
    label.textContent = text;
    const w = Math.max(58, text.length * 5.6);
    const h = 17;
    // מונע חריגה מקצוות הגרף
    const bx = Math.min(Math.max(cx - w / 2, 2), W - w - 2);
    const by = cy - h - 8 < 2 ? cy + 10 : cy - h - 8;
    bg.setAttribute('x', bx);
    bg.setAttribute('y', by);
    bg.setAttribute('width', w);
    bg.setAttribute('height', h);
    label.setAttribute('x', bx + w / 2);
    label.setAttribute('y', by + 12);
    tip.style.display = '';
  };

  svg.querySelectorAll('.tp-hit').forEach((hit) => {
    hit.addEventListener('pointerenter', () => show(hit));
    hit.addEventListener('pointerdown', () => show(hit));
  });
  // נגיעה מחוץ לנקודה מסתירה את התווית
  svg.addEventListener('pointerleave', () => (tip.style.display = 'none'));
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

// כשמוסיפים הוצאה, גוללים קודם לאזור הסכומים ורק אז מפעילים את
// אנימציית ירידת הכסף - אחרת היא רצה מחוץ למסך ואין לה ערך.
// בזמן הגלילה משהים את עדכוני ה-SSE כדי שהאנימציה לא תוקדם.
let holdUpdates = false;

function scrollToTotalsThen(done) {
  const hero = document.getElementById('sec-overview');
  const rect = hero.getBoundingClientRect();
  const alreadyVisible = rect.top >= 0 && rect.bottom <= window.innerHeight;
  if (alreadyVisible) return done();

  let finished = false;
  const finish = () => {
    if (finished) return;
    finished = true;
    window.removeEventListener('scrollend', finish);
    done();
  };
  // scrollend נתמך בדפדפנים מודרניים; ה-timeout הוא גיבוי לאחרים
  window.addEventListener('scrollend', finish, { once: true });
  setTimeout(finish, 1000);
  hero.scrollIntoView({ behavior: 'smooth', block: 'start' });
}

$('#expense-form').addEventListener('submit', async (e) => {
  e.preventDefault();
  const err = $('#form-error');
  err.hidden = true;
  try {
    holdUpdates = true;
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
    scrollToTotalsThen(() => {
      holdUpdates = false;
      loadState();
      toast('ההוצאה נוספה ✓');
    });
  } catch (ex) {
    holdUpdates = false;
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

// הפעלה/כיבוי של העברת יתרה בין שבועות
$('#carry-toggle').addEventListener('change', async (e) => {
  const on = e.target.checked;
  try {
    await api('/api/settings', { method: 'PUT', body: JSON.stringify({ carry_over: on }) });
    toast(on ? 'העברת יתרה בין שבועות הופעלה ✓' : 'העברת יתרה כובתה');
    loadState();
  } catch (ex) {
    toast(ex.message);
    e.target.checked = !on;
  }
});

// לחיצה על שבוע בארכיון - מציגה אותו בכל המסך
$('#history').addEventListener('click', (e) => {
  if (e.target.closest('.hist-report')) return; // קישור הדוח נפתח בעצמו
  const row = e.target.closest('.hist-row');
  if (!row) return;
  state.selectedWeek = row.dataset.week;
  loadState().then(() => {
    document.getElementById('sec-list')?.scrollIntoView({ behavior: 'smooth' });
  });
});

// ----- ניווט תחתון -----
const navButtons = document.querySelectorAll('.bottom-nav button');
navButtons.forEach((btn) =>
  btn.addEventListener('click', () => {
    const target = document.getElementById(btn.dataset.goto);
    if (target) target.scrollIntoView({ behavior: 'smooth', block: 'start' });
  })
);
// סימון הסקשן הפעיל בעת גלילה.
// מחושב מפורשות (ולא ב-IntersectionObserver) כדי שראש העמוד תמיד יסמן
// "סקירה" ותחתית העמוד תמיד תסמן "הגדרות".
const NAV_SECTIONS = ['sec-overview', 'sec-stats', 'sec-add', 'sec-list', 'sec-settings'];

function updateActiveNav() {
  const y = window.scrollY;
  const docH = document.documentElement.scrollHeight;
  let activeId;

  if (y <= 24) {
    activeId = NAV_SECTIONS[0]; // ראש העמוד = סקירה
  } else if (y + window.innerHeight >= docH - 24) {
    activeId = NAV_SECTIONS[NAV_SECTIONS.length - 1]; // תחתית = הגדרות
  } else {
    // הסקשן האחרון שראשו כבר עבר את קו הייחוס (רבע גובה המסך)
    const line = y + window.innerHeight * 0.25;
    activeId = NAV_SECTIONS[0];
    for (const id of NAV_SECTIONS) {
      const el = document.getElementById(id);
      if (el && el.getBoundingClientRect().top + y <= line) activeId = id;
    }
  }

  navButtons.forEach((b) => b.classList.toggle('active', b.dataset.goto === activeId));
}

let navTick = false;
window.addEventListener(
  'scroll',
  () => {
    if (navTick) return;
    navTick = true;
    requestAnimationFrame(() => {
      navTick = false;
      updateActiveNav();
    });
  },
  { passive: true }
);
window.addEventListener('resize', updateActiveNav);
updateActiveNav();

// ----- סריקת צילום מסך של עסקאות -----
// ה-OCR רץ בדפדפן (tesseract.js נטען רק בלחיצה הראשונה), והטקסט נשלח
// לשרת לניתוח והצעת קטגוריות. שום תמונה לא עוזבת את המכשיר.
const TESSERACT_CDN = 'https://cdn.jsdelivr.net/npm/tesseract.js@5/dist/tesseract.min.js';
let tesseractLoading = null;
let scanItems = [];
let scanCategories = [];

// מכין את התמונה ל-OCR: הגדלה, גווני אפור והגברת ניגודיות.
// צילומי מסך של ארנק מכילים טקסט אפור בהיר, ובלי העיבוד הזה Tesseract
// מפספס שורות שלמות או מפצל ספרות.
function preprocessImage(file) {
  return new Promise((resolve, reject) => {
    const img = new Image();
    img.onload = () => {
      // מגדילים לרוחב ~1400px (עוזר מאוד לזיהוי), עם תקרה למניעת עומס זיכרון
      const targetW = Math.min(1400, Math.max(img.width, 900));
      let scale = targetW / img.width;
      const MAX_PIXELS = 4_000_000;
      if (img.width * scale * img.height * scale > MAX_PIXELS) {
        scale = Math.sqrt(MAX_PIXELS / (img.width * img.height));
      }
      const w = Math.round(img.width * scale);
      const h = Math.round(img.height * scale);

      const canvas = document.createElement('canvas');
      canvas.width = w;
      canvas.height = h;
      const ctx = canvas.getContext('2d', { willReadFrequently: true });
      ctx.imageSmoothingQuality = 'high';
      ctx.drawImage(img, 0, 0, w, h);

      const data = ctx.getImageData(0, 0, w, h);
      const px = data.data;
      // גווני אפור + מתיחת ניגודיות סביב סף בינוני
      for (let i = 0; i < px.length; i += 4) {
        const g = 0.299 * px[i] + 0.587 * px[i + 1] + 0.114 * px[i + 2];
        // כל מה שבהיר מ-190 -> לבן; כהה מ-110 -> שחור; באמצע נמתח ליניארית
        let v;
        if (g > 190) v = 255;
        else if (g < 110) v = 0;
        else v = ((g - 110) / 80) * 255;
        px[i] = px[i + 1] = px[i + 2] = v;
        px[i + 3] = 255;
      }
      ctx.putImageData(data, 0, 0);
      canvas.toBlob((blob) => (blob ? resolve(blob) : reject(new Error('עיבוד התמונה נכשל'))), 'image/png');
      URL.revokeObjectURL(img.src);
    };
    img.onerror = () => reject(new Error('לא הצלחנו לקרוא את התמונה'));
    img.src = URL.createObjectURL(file);
  });
}

// שולף את שורות הטקסט עם מרכז הגובה שלהן, לשיוך סכום לשם לפי מיקום.
function linesWithPosition(data) {
  const out = [];
  for (const block of data?.blocks ?? []) {
    for (const para of block.paragraphs ?? []) {
      for (const line of para.lines ?? []) {
        const text = String(line.text ?? '').trim();
        if (text && line.bbox) out.push({ text, y: Math.round((line.bbox.y0 + line.bbox.y1) / 2) });
      }
    }
  }
  return out;
}

function loadTesseract() {
  if (window.Tesseract) return Promise.resolve(window.Tesseract);
  if (tesseractLoading) return tesseractLoading;
  tesseractLoading = new Promise((resolve, reject) => {
    const s = document.createElement('script');
    s.src = TESSERACT_CDN;
    s.onload = () => (window.Tesseract ? resolve(window.Tesseract) : reject(new Error('טעינת הסורק נכשלה')));
    s.onerror = () => reject(new Error('לא הצלחנו לטעון את הסורק — בדקו חיבור לאינטרנט'));
    document.head.appendChild(s);
  });
  return tesseractLoading;
}

function openScanModal(mode = 'scan') {
  $('#scan-modal').hidden = false;
  $('#scan-progress').hidden = mode !== 'scan';
  $('#paste-area').hidden = mode !== 'paste';
  $('#scan-results').hidden = true;
  $('#scan-confirm').hidden = true;
  $('#scan-error').hidden = true;
  $('#paste-error').hidden = true;
  $('#scan-bar').style.width = '0%';
  $('#scan-title').textContent = mode === 'paste' ? 'הדבקת טקסט' : 'סריקת עסקאות';
}

function closeScanModal() {
  $('#scan-modal').hidden = true;
}

function scanStatus(msg, pct) {
  $('#scan-status').textContent = msg;
  if (pct != null) $('#scan-bar').style.width = Math.round(pct * 100) + '%';
}

$('#scan-btn').addEventListener('click', () => $('#scan-input').click());

// מסלול הדבקת טקסט: מדויק יותר מ-OCR בדפדפן, כי הוא משתמש בזיהוי
// הטקסט של מערכת ההפעלה (למשל Live Text באייפון).
$('#paste-btn').addEventListener('click', () => {
  openScanModal('paste');
  $('#paste-text').value = '';
  setTimeout(() => $('#paste-text').focus(), 100);
});

$('#paste-go').addEventListener('click', async () => {
  const err = $('#paste-error');
  err.hidden = true;
  const text = $('#paste-text').value;
  if (!text.trim()) {
    err.textContent = 'לא הודבק טקסט';
    err.hidden = false;
    return;
  }
  try {
    const result = await api('/api/receipt/parse', { method: 'POST', body: JSON.stringify({ text }) });
    scanItems = result.items ?? [];
    scanCategories = result.categories ?? [];
    if (!scanItems.length) {
      err.textContent = 'לא זוהו עסקאות בטקסט. ודאו שיש סכומים (למשל ₪45.00).';
      err.hidden = false;
      return;
    }
    $('#paste-area').hidden = true;
    renderScanResults();
  } catch (ex) {
    err.textContent = ex.message;
    err.hidden = false;
  }
});
$('#scan-close').addEventListener('click', closeScanModal);
$('#scan-cancel').addEventListener('click', closeScanModal);
$('#scan-modal').addEventListener('click', (e) => {
  if (e.target.id === 'scan-modal') closeScanModal();
});

$('#scan-input').addEventListener('change', async (e) => {
  const file = e.target.files?.[0];
  e.target.value = ''; // מאפשר לבחור שוב את אותו קובץ
  if (!file) return;

  openScanModal();
  try {
    scanStatus('טוען את הסורק…', 0.05);
    const Tesseract = await loadTesseract();

    scanStatus('מכין את התמונה…', 0.12);
    const prepared = await preprocessImage(file);

    // שני מעברי OCR על אותה תמונה:
    // א. עברית+אנגלית - לשמות בתי העסק ולתאריכים
    // ב. אנגלית בלבד עם רשימת תווים ספרתית - לסכומים.
    // המודל העברי פוגע קשות בזיהוי ספרות (נמדד: 2/10 מול 10/10),
    // ולכן הסכומים נלקחים אך ורק מהמעבר הספרתי.
    scanStatus('קורא שמות בתי עסק…', 0.2);
    const namesRes = await Tesseract.recognize(
      prepared,
      'heb+eng',
      {
        logger: (m) => {
          if (m.status === 'recognizing text') scanStatus('קורא שמות בתי עסק…', 0.2 + m.progress * 0.35);
        },
        tessedit_pageseg_mode: '6',
        preserve_interword_spaces: '1',
      },
      { blocks: true, text: true }
    );

    scanStatus('קורא סכומים…', 0.58);
    const amountsRes = await Tesseract.recognize(
      prepared,
      'eng',
      {
        logger: (m) => {
          if (m.status === 'recognizing text') scanStatus('קורא סכומים…', 0.58 + m.progress * 0.35);
        },
        tessedit_pageseg_mode: '6',
        tessedit_char_whitelist: '0123456789.,₪€$£ ',
      },
      { blocks: true, text: true }
    );

    scanStatus('מנתח עסקאות…', 0.95);
    const result = await api('/api/receipt/parse', {
      method: 'POST',
      body: JSON.stringify({
        text: namesRes?.data?.text ?? '',
        amountsText: amountsRes?.data?.text ?? '',
        // שורות עם מיקום אנכי - מאפשרות שיוך סכום לשם לפי מיקום ולא לפי סדר
        nameLines: linesWithPosition(namesRes?.data),
        amountLines: linesWithPosition(amountsRes?.data),
      }),
    });

    scanItems = result.items ?? [];
    scanCategories = result.categories ?? [];
    if (!scanItems.length) {
      $('#scan-progress').hidden = true;
      $('#scan-results').hidden = false;
      $('#scan-rows').innerHTML =
        '<div class="chart-empty">לא זוהו עסקאות בתמונה.<br>נסו צילום מסך ברור יותר, או הוסיפו ידנית.</div>';
      $('#scan-user-tabs').innerHTML = '';
      $('#scan-title').textContent = 'לא נמצאו עסקאות';
      return;
    }
    renderScanResults();
  } catch (ex) {
    $('#scan-progress').hidden = true;
    $('#scan-results').hidden = false;
    $('#scan-rows').innerHTML = `<div class="chart-empty">${esc(ex.message)}</div>`;
    $('#scan-title').textContent = 'הסריקה נכשלה';
  }
});

function renderScanResults() {
  $('#scan-progress').hidden = true;
  $('#paste-area').hidden = true;
  $('#scan-results').hidden = false;
  $('#scan-confirm').hidden = false;
  $('#scan-title').textContent = `זוהו ${scanItems.length} עסקאות`;

  const users = state.data?.users ?? [];
  $('#scan-user-tabs').innerHTML = users
    .map(
      (u) =>
        `<button type="button" class="tab ${u.id === state.activeUserId ? 'active' : ''}" data-scan-uid="${u.id}">${esc(u.name)}</button>`
    )
    .join('');

  const catOptions = (selectedId) =>
    scanCategories
      .map(
        (c) =>
          `<option value="${c.id}" ${c.id === selectedId ? 'selected' : ''}>${esc(c.icon || '')} ${esc(c.name)}</option>`
      )
      .join('');

  $('#scan-rows').innerHTML = scanItems
    .map((it, i) => {
      const warn = it.outsideCurrentWeek
        ? `<span class="scan-warn" title="ההוצאה תירשם לשבוע שבו בוצעה">📅 תירשם לשבוע קודם</span>`
        : '';
      const fx = it.foreignCurrency
        ? `<span class="scan-warn fx" title="הזינו את הסכום שחויב בשקלים">💱 ${esc(it.currency)} — עדכנו לסכום בשקלים</span>`
        : '';
      const guessTag = it.matched
        ? '<span class="scan-tag ok">זוהתה אוטומטית</span>'
        : '<span class="scan-tag manual">בחרו קטגוריה</span>';
      return `
      <div class="scan-row ${it.matched && !it.foreignCurrency ? '' : 'needs-attention'}">
        <label class="scan-check">
          <input type="checkbox" data-scan-i="${i}" checked />
        </label>
        <div class="scan-main">
          <div class="scan-line1">
            <input class="scan-name-in" type="text" maxlength="60" value="${esc(it.merchant)}"
                   placeholder="שם בית העסק" data-scan-name="${i}" />
            <input class="scan-amount-in" type="number" inputmode="decimal" min="0.01" step="0.01"
                   value="${it.amount}" data-scan-amount="${i}" />
          </div>
          <div class="scan-line2">${guessTag}${fx}${warn}</div>
          <div class="scan-line3">
            <select class="scan-cat" data-scan-cat="${i}">${catOptions(it.category_id)}</select>
            <input class="scan-date-in" type="date" value="${esc(it.date ?? '')}" max="${todayStr()}"
                   title="תאריך העסקה — קובע לאיזה שבוע היא תירשם" data-scan-date="${i}" />
          </div>
        </div>
      </div>`;
    })
    .join('');
}

$('#scan-user-tabs').addEventListener('click', (e) => {
  const id = e.target.dataset.scanUid;
  if (!id) return;
  state.activeUserId = Number(id);
  localStorage.setItem('activeUserId', id);
  renderScanResults();
});

$('#scan-confirm').addEventListener('click', async () => {
  const err = $('#scan-error');
  err.hidden = true;
  const chosen = [];
  let invalid = 0;
  document.querySelectorAll('[data-scan-i]').forEach((cb) => {
    if (!cb.checked) return;
    const i = Number(cb.dataset.scanI);
    // הערכים נלקחים מהשדות שניתנים לעריכה, כדי שתיקון ידני ייכנס לחשבון
    const amount = Number(document.querySelector(`[data-scan-amount="${i}"]`).value);
    if (!Number.isFinite(amount) || amount <= 0) {
      invalid += 1;
      return;
    }
    chosen.push({
      amount,
      category_id: Number(document.querySelector(`[data-scan-cat="${i}"]`).value),
      note: document.querySelector(`[data-scan-name="${i}"]`).value.trim(),
      // התאריך קובע לאיזה שבוע ההוצאה תירשם
      date: document.querySelector(`[data-scan-date="${i}"]`).value || null,
    });
  });

  if (invalid) {
    err.textContent = `${invalid} שורות עם סכום לא תקין — תקנו אותן או בטלו את הסימון`;
    err.hidden = false;
    return;
  }
  if (!chosen.length) {
    err.textContent = 'לא נבחרה אף עסקה';
    err.hidden = false;
    return;
  }

  try {
    const r = await api('/api/expenses/bulk', {
      method: 'POST',
      body: JSON.stringify({ user_id: state.activeUserId, items: chosen }),
    });
    closeScanModal();
    scrollToTotalsThen(() => {
      loadState();
      // חלק מההוצאות עשויות להיכנס לשבועות קודמים ולכן לא יופיעו כאן
      toast(
        r.pastWeeks
          ? `נוספו ${r.added} הוצאות ✓ (${r.pastWeeks} לשבועות קודמים — ראו בארכיון)`
          : `נוספו ${r.added} הוצאות ✓`
      );
    });
  } catch (ex) {
    err.textContent = ex.message;
    err.hidden = false;
  }
});

// ----- זמן אמת -----
function connectRealtime() {
  const es = new EventSource('/api/events');
  // בזמן גלילה לאזור הסכומים (אחרי הוספת הוצאה) העדכון מושהה,
  // כי loadState ייקרא ממילא בסוף הגלילה - ואז האנימציה תיראה.
  es.addEventListener('update', () => {
    if (!holdUpdates) loadState();
  });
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

// אייקון הקטגוריה מגיע מהשרת (מקור אמת יחיד) לפי שם הקטגוריה.
function iconFor(categoryName) {
  const c = state.data?.categories?.find((x) => x.name === categoryName);
  return esc(c?.icon || '🏷️');
}
// תאריך היום בפורמט YYYY-MM-DD (לפי אזור הזמן המקומי, לא UTC)
function todayStr() {
  const d = new Date();
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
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
