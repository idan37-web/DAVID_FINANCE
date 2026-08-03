import express from 'express';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';
import { weekStart, weekEnd, addDays, isValidDateStr } from './week.js';
import { parseTransactions, mergeTwoPass, mergeByPosition } from './receipt.js';
import { guessCategory, categoryIcon } from './merchants.js';

const __dirname = dirname(fileURLToPath(import.meta.url));

// בונה את אפליקציית ה-Express סביב חיבור DB נתון (מאפשר בדיקות עם DB זמני).
export function createApp(db) {
  const app = express();
  // גבול גדול יחסית: טקסט OCR מצילום מסך יכול להיות ארוך.
  app.use(express.json({ limit: '1mb' }));
  app.use(express.static(join(__dirname, '..', 'public')));

  // עוטף ראוטים אסינכרוניים כך ששגיאות יגיעו ל-error handler ולא יפילו את השרת.
  const wrap = (fn) => (req, res, next) => fn(req, res, next).catch(next);

  // ----- זמן אמת: Server-Sent Events -----
  const sseClients = new Set();

  function broadcast() {
    for (const res of sseClients) res.write('event: update\ndata: {}\n\n');
  }

  app.get('/api/events', (req, res) => {
    res.set({
      'Content-Type': 'text/event-stream',
      'Cache-Control': 'no-cache',
      Connection: 'keep-alive',
    });
    res.flushHeaders();
    res.write('retry: 3000\n\n');
    sseClients.add(res);
    const heartbeat = setInterval(() => res.write(': ping\n\n'), 25000);
    req.on('close', () => {
      clearInterval(heartbeat);
      sseClients.delete(res);
    });
  });

  // בדיקת חיים - משמש גם שירות פינג חיצוני שמונע מהשרת "להירדם".
  app.get('/api/health', (req, res) => res.json({ ok: true }));

  const round2 = (n) => Math.round(n * 100) / 100;

  async function getSetting(key, fallback) {
    const row = await db.get('SELECT value FROM settings WHERE key = ?', [key]);
    return row ? row.value : fallback;
  }

  // מחשב לכל שבוע (מהשבוע הראשון עם נתונים ועד היום) את התקציב, ההוצאות
  // והיתרה של כל משתמש. כשהעברת יתרה (carry-over) פעילה, יתרת שבוע אחד
  // מצטרפת לתקציב השבוע הבא - לכן החישוב הולך בשרשרת מההתחלה.
  async function weekFinances(targetWeek) {
    const currentWeek = weekStart();
    const carryEnabled = (await getSetting('carry_over', '0')) === '1';
    const users = await db.all('SELECT id, name, weekly_budget FROM users ORDER BY id');

    // מקבע את תקציבי השבוע הנוכחי, כדי ששבועות עבר יישארו עם התקציב שהיה בהם.
    for (const u of users) {
      await db.run(
        `INSERT INTO week_budgets (week_start, user_id, budget) VALUES (?, ?, ?)
         ON CONFLICT(week_start, user_id) DO UPDATE SET budget = excluded.budget`,
        [currentWeek, u.id, u.weekly_budget]
      );
    }

    const spentRows = await db.all(
      'SELECT user_id, week_start, SUM(amount) AS total FROM expenses GROUP BY user_id, week_start'
    );
    const snapRows = await db.all('SELECT week_start, user_id, budget FROM week_budgets');
    const spentMap = new Map(spentRows.map((r) => [`${r.week_start}|${r.user_id}`, r.total]));
    const snapMap = new Map(snapRows.map((r) => [`${r.week_start}|${r.user_id}`, r.budget]));

    const allWeeks = [
      ...new Set([
        ...spentRows.map((r) => r.week_start),
        ...snapRows.map((r) => r.week_start),
        targetWeek,
        currentWeek,
      ]),
    ].sort();
    const firstWeek = allWeeks[0];
    const lastWeek = allWeeks[allWeeks.length - 1];

    const byWeek = new Map();
    const carry = Object.fromEntries(users.map((u) => [u.id, 0]));
    // מגבלת בטיחות: עד 5 שנים של שבועות, כדי שהלולאה תמיד תסתיים.
    for (let w = firstWeek, guard = 0; w <= lastWeek && guard < 260; w = addDays(w, 7), guard++) {
      const perUser = {};
      for (const u of users) {
        const base = snapMap.get(`${w}|${u.id}`) ?? u.weekly_budget;
        const total = round2(base + (carryEnabled ? carry[u.id] : 0));
        const spent = round2(spentMap.get(`${w}|${u.id}`) ?? 0);
        const remaining = round2(total - spent);
        perUser[u.id] = {
          base: round2(base),
          carry: carryEnabled ? round2(total - base) : 0,
          total,
          spent,
          remaining,
        };
        carry[u.id] = remaining;
      }
      byWeek.set(w, perUser);
    }
    return { users, byWeek, carryEnabled, currentWeek };
  }

  // פילוח הוצאות לפי קטגוריה עבור רשימת הוצאות נתונה.
  function categoryBreakdown(expenses) {
    const map = new Map();
    for (const e of expenses) {
      const cur = map.get(e.category_name) || { name: e.category_name, amount: 0, count: 0 };
      cur.amount = round2(cur.amount + e.amount);
      cur.count += 1;
      map.set(e.category_name, cur);
    }
    return [...map.values()].sort((a, b) => b.amount - a.amount);
  }

  // מגמת הוצאות משק הבית ב-8 השבועות האחרונים (כולל שבועות ריקים, לרצף בגרף).
  async function weeklyTrend(current) {
    const rows = await db.all(
      'SELECT week_start, SUM(amount) AS total FROM expenses GROUP BY week_start'
    );
    const totals = Object.fromEntries(rows.map((r) => [r.week_start, r.total]));
    const out = [];
    for (let i = 7; i >= 0; i--) {
      const w = addDays(current, -7 * i);
      out.push({ week: w, total: round2(totals[w] || 0) });
    }
    return out;
  }

  async function stateForWeek(week) {
    const fin = await weekFinances(week);
    const currentWeek = fin.currentWeek;
    const expenses = await db.all(
      `SELECT e.id, e.user_id, e.category_id, e.amount, e.note, e.created_at,
              u.name AS user_name, c.name AS category_name
       FROM expenses e
       JOIN users u ON u.id = e.user_id
       JOIN categories c ON c.id = e.category_id
       WHERE e.week_start = ?
       ORDER BY e.created_at DESC, e.id DESC`,
      [week]
    );

    const wf = fin.byWeek.get(week) ?? {};
    const users = fin.users.map((u) => {
      const f = wf[u.id] ?? {
        base: u.weekly_budget, carry: 0, total: u.weekly_budget, spent: 0, remaining: u.weekly_budget,
      };
      return {
        id: u.id,
        name: u.name,
        weekly_budget: u.weekly_budget, // התקציב הבסיסי הנוכחי (למסך ההגדרות)
        base_budget: f.base,            // התקציב הבסיסי של השבוע המוצג
        carry: f.carry,                 // העברה משבוע קודם (0 כשהתכונה כבויה)
        budget_total: f.total,          // התקציב בפועל לשבוע = בסיס + העברה
        spent: f.spent,
        remaining: f.remaining,
      };
    });
    const household = {
      budget: round2(users.reduce((s, u) => s + u.budget_total, 0)),
      spent: round2(users.reduce((s, u) => s + u.spent, 0)),
    };
    household.remaining = round2(household.budget - household.spent);

    // השוואה לשבוע שקדם לשבוע המוצג.
    const prevWeek = addDays(week, -7);
    const prevCats = await db.all(
      `SELECT c.name, SUM(e.amount) AS amount
       FROM expenses e JOIN categories c ON c.id = e.category_id
       WHERE e.week_start = ? GROUP BY c.name`,
      [prevWeek]
    );
    const byCategory = categoryBreakdown(expenses);
    const prevMap = Object.fromEntries(prevCats.map((c) => [c.name, round2(c.amount)]));
    const curMap = Object.fromEntries(byCategory.map((c) => [c.name, c.amount]));
    const comparison = {
      previousWeek: prevWeek,
      total: {
        current: household.spent,
        previous: round2(prevCats.reduce((s, c) => s + c.amount, 0)),
      },
      categories: [...new Set([...Object.keys(curMap), ...Object.keys(prevMap)])]
        .map((name) => ({ name, current: curMap[name] || 0, previous: prevMap[name] || 0 }))
        .sort((a, b) => b.current + b.previous - (a.current + a.previous)),
    };

    // ארכיון: שבועות קודמים עם פעילות, מהחדש לישן.
    const expenseWeeks = (
      await db.all('SELECT DISTINCT week_start FROM expenses ORDER BY week_start DESC')
    ).map((r) => r.week_start);
    const history = expenseWeeks
      .filter((w) => w !== currentWeek)
      .slice(0, 12)
      .map((w) => {
        const f = fin.byWeek.get(w) ?? {};
        const vals = fin.users.map((u) => f[u.id]).filter(Boolean);
        return {
          week: w,
          end: weekEnd(w),
          budget: round2(vals.reduce((s, v) => s + v.total, 0)),
          spent: round2(vals.reduce((s, v) => s + v.spent, 0)),
          remaining: round2(vals.reduce((s, v) => s + v.remaining, 0)),
        };
      });

    return {
      week: { start: week, end: weekEnd(week), isCurrent: week === currentWeek },
      currentWeek,
      users,
      household,
      categories: (await db.all('SELECT id, name FROM categories ORDER BY name')).map((c) => ({
        ...c,
        icon: categoryIcon(c.name),
      })),
      expenses,
      byCategory,
      trend: await weeklyTrend(currentWeek),
      weeks: [...new Set([currentWeek, ...expenseWeeks])],
      comparison,
      history,
      settings: { carry_over: fin.carryEnabled },
    };
  }

  // ----- API -----

  // מצב מלא של שבוע (ברירת מחדל: השבוע הנוכחי).
  app.get('/api/state', wrap(async (req, res) => {
    const week = req.query.week ?? weekStart();
    if (!isValidDateStr(week)) return res.status(400).json({ error: 'תאריך שבוע לא תקין' });
    res.json(await stateForWeek(week));
  }));

  // הוספת הוצאה - תמיד נרשמת לשבוע הנוכחי.
  app.post('/api/expenses', wrap(async (req, res) => {
    const { user_id, category_id, amount, note } = req.body ?? {};
    const numAmount = Number(amount);
    if (!(await db.get('SELECT id FROM users WHERE id = ?', [user_id ?? null]))) {
      return res.status(400).json({ error: 'משתמש לא קיים' });
    }
    if (!(await db.get('SELECT id FROM categories WHERE id = ?', [category_id ?? null]))) {
      return res.status(400).json({ error: 'קטגוריה לא קיימת' });
    }
    if (!Number.isFinite(numAmount) || numAmount <= 0) {
      return res.status(400).json({ error: 'סכום ההוצאה חייב להיות מספר חיובי' });
    }
    const info = await db.run(
      'INSERT INTO expenses (user_id, category_id, amount, note, week_start) VALUES (?, ?, ?, ?, ?)',
      [user_id, category_id, round2(numAmount), String(note ?? '').trim().slice(0, 200), weekStart()]
    );
    broadcast();
    res.status(201).json({ id: info.lastInsertRowid });
  }));

  // ניתוח טקסט שנסרק מצילום מסך של עסקאות, והצעת קטגוריה לכל שורה.
  // לא שומר כלום - רק מחזיר מועמדים לאישור המשתמש.
  app.post('/api/receipt/parse', wrap(async (req, res) => {
    const text = String(req.body?.text ?? '');
    // amountsText מגיע ממעבר OCR נפרד (ספרות בלבד) שמדויק הרבה יותר לסכומים.
    const amountsText = String(req.body?.amountsText ?? '');
    // הצורה המועדפת: שורות עם מיקום אנכי משני המעברים, לשיוך לפי מיקום.
    const nameLines = Array.isArray(req.body?.nameLines) ? req.body.nameLines : null;
    const amountLines = Array.isArray(req.body?.amountLines) ? req.body.amountLines : null;

    if (!text.trim() && !amountLines?.length) {
      return res.status(400).json({ error: 'לא זוהה טקסט בתמונה' });
    }

    const categories = (await db.all('SELECT id, name FROM categories ORDER BY name')).map((c) => ({
      ...c,
      icon: categoryIcon(c.name),
    }));
    const current = weekStart();

    let parsed;
    if (amountLines?.length) {
      parsed = mergeByPosition(nameLines ?? [], amountLines);
    } else if (amountsText.trim()) {
      parsed = mergeTwoPass(text, amountsText);
    } else {
      parsed = parseTransactions(text);
    }

    const items = parsed
      .filter((t) => Number.isFinite(t.amount) && t.amount > 0)
      .map((t) => {
        const { category, matched } = guessCategory(t.merchant, categories);
        return {
          merchant: t.merchant,
          amount: t.amount,
          date: t.date,
          // הוצאה נרשמת תמיד לשבוע הנוכחי; מסמנים אם התאריך שייך לשבוע אחר.
          outsideCurrentWeek: t.date ? weekStart(new Date(`${t.date}T12:00:00`)) !== current : false,
          // מטבע זר: הסכום נקלט כפי שהוא, והמשתמש מתבקש להזין את החיוב בשקלים.
          currency: t.currency ?? 'ILS',
          foreignCurrency: (t.currency ?? 'ILS') !== 'ILS',
          category_id: category?.id ?? null,
          category_name: category?.name ?? null,
          category_icon: category?.icon ?? null,
          matched,
        };
      });

    res.json({ items, categories });
  }));

  // הוספת כמה הוצאות בבת אחת (אחרי אישור המשתמש במסך הסריקה).
  app.post('/api/expenses/bulk', wrap(async (req, res) => {
    const items = Array.isArray(req.body?.items) ? req.body.items : null;
    const userId = req.body?.user_id;
    if (!items?.length) return res.status(400).json({ error: 'לא נשלחו הוצאות' });
    if (items.length > 50) return res.status(400).json({ error: 'יותר מדי הוצאות בבת אחת' });
    if (!(await db.get('SELECT id FROM users WHERE id = ?', [userId ?? null]))) {
      return res.status(400).json({ error: 'משתמש לא קיים' });
    }

    const currentWeek = weekStart();
    // תאריך עתידי אינו הגיוני לעסקה שכבר בוצעה - נרשם לשבוע הנוכחי.
    const today = new Date().toISOString().slice(0, 10);

    let added = 0;
    const weeks = new Set();
    for (const item of items) {
      const amount = Number(item?.amount);
      if (!Number.isFinite(amount) || amount <= 0) continue;
      if (!(await db.get('SELECT id FROM categories WHERE id = ?', [item?.category_id ?? null]))) {
        continue;
      }

      // ההוצאה משויכת לשבוע שבו היא באמת בוצעה, לפי התאריך שנסרק.
      const date = isValidDateStr(item?.date) && item.date <= today ? item.date : null;
      const week = date ? weekStart(new Date(`${date}T12:00:00Z`)) : currentWeek;
      // created_at משקף את מועד העסקה, כדי שהפירוט והדוחות יציגו אותו נכון
      const createdAt = date ? `${date} 12:00:00` : null;

      if (createdAt) {
        await db.run(
          `INSERT INTO expenses (user_id, category_id, amount, note, week_start, created_at)
           VALUES (?, ?, ?, ?, ?, ?)`,
          [
            userId,
            item.category_id,
            round2(amount),
            String(item?.note ?? '').trim().slice(0, 200),
            week,
            createdAt,
          ]
        );
      } else {
        await db.run(
          'INSERT INTO expenses (user_id, category_id, amount, note, week_start) VALUES (?, ?, ?, ?, ?)',
          [userId, item.category_id, round2(amount), String(item?.note ?? '').trim().slice(0, 200), week]
        );
      }
      weeks.add(week);
      added += 1;
    }

    if (!added) return res.status(400).json({ error: 'אף הוצאה לא הייתה תקינה' });
    broadcast();
    // מדווחים לכמה שבועות קודמים נכנסו הוצאות, כדי שהמשתמש יבין
    // למה חלקן לא מופיעות במסך השבוע הנוכחי.
    res.status(201).json({
      added,
      weeks: [...weeks].sort(),
      pastWeeks: [...weeks].filter((w) => w !== currentWeek).length,
    });
  }));

  // מחיקת הוצאה (תיקון טעות הקלדה).
  app.delete('/api/expenses/:id', wrap(async (req, res) => {
    const expense = await db.get('SELECT id FROM expenses WHERE id = ?', [req.params.id]);
    if (!expense) return res.status(404).json({ error: 'הוצאה לא נמצאה' });
    await db.run('DELETE FROM expenses WHERE id = ?', [req.params.id]);
    broadcast();
    res.json({ ok: true });
  }));

  // הוספת קטגוריה חדשה.
  app.post('/api/categories', wrap(async (req, res) => {
    const name = String(req.body?.name ?? '').trim();
    if (!name) return res.status(400).json({ error: 'יש להזין שם קטגוריה' });
    if (name.length > 40) return res.status(400).json({ error: 'שם קטגוריה ארוך מדי' });
    try {
      const info = await db.run('INSERT INTO categories (name) VALUES (?)', [name]);
      broadcast();
      res.status(201).json({ id: info.lastInsertRowid, name });
    } catch (e) {
      if (String(e.message).includes('UNIQUE')) {
        return res.status(409).json({ error: 'קטגוריה בשם זה כבר קיימת' });
      }
      throw e;
    }
  }));

  // עדכון שם / תקציב שבועי של משתמש.
  app.put('/api/users/:id', wrap(async (req, res) => {
    const user = await db.get('SELECT id, name, weekly_budget FROM users WHERE id = ?', [req.params.id]);
    if (!user) return res.status(404).json({ error: 'משתמש לא נמצא' });
    const name = req.body?.name !== undefined ? String(req.body.name).trim() : user.name;
    const budget =
      req.body?.weekly_budget !== undefined ? Number(req.body.weekly_budget) : user.weekly_budget;
    if (!name || name.length > 40) return res.status(400).json({ error: 'שם משתמש לא תקין' });
    if (!Number.isFinite(budget) || budget < 0) {
      return res.status(400).json({ error: 'תקציב שבועי חייב להיות מספר אי-שלילי' });
    }
    await db.run('UPDATE users SET name = ?, weekly_budget = ? WHERE id = ?', [
      name,
      round2(budget),
      user.id,
    ]);
    broadcast();
    res.json({ ok: true });
  }));

  // עדכון הגדרות משק הבית (כרגע: העברת יתרה בין שבועות).
  app.put('/api/settings', wrap(async (req, res) => {
    if (typeof req.body?.carry_over !== 'boolean') {
      return res.status(400).json({ error: 'הגדרה לא תקינה' });
    }
    await db.run(
      `INSERT INTO settings (key, value) VALUES ('carry_over', ?)
       ON CONFLICT(key) DO UPDATE SET value = excluded.value`,
      [req.body.carry_over ? '1' : '0']
    );
    broadcast();
    res.json({ ok: true });
  }));

  // דוח שבועי כקובץ CSV מאורגן בסקשנים (נפתח באקסל, כולל BOM לעברית).
  app.get('/api/report.csv', wrap(async (req, res) => {
    const week = req.query.week ?? weekStart();
    if (!isValidDateStr(week)) return res.status(400).json({ error: 'תאריך שבוע לא תקין' });
    const s = await stateForWeek(week);
    const esc = (v) => `"${String(v).replaceAll('"', '""')}"`;
    const row = (...cells) => cells.map(esc).join(',');
    const pct = (v) => (s.household.spent > 0 ? Math.round((v / s.household.spent) * 100) + '%' : '0%');

    const lines = [
      row('דוח הוצאות שבועי'),
      row('שבוע', `${week} עד ${s.week.end}`),
      '',
      row('סיכום משק הבית'),
      row('תקציב', s.household.budget),
      row('סך הוצאות', s.household.spent),
      row('נותר', s.household.remaining),
      '',
      row('פילוח לפי קטגוריה', 'סכום', 'אחוז', 'מספר הוצאות'),
      ...s.byCategory.map((c) => row(c.name, c.amount, pct(c.amount), c.count)),
    ];

    for (const u of s.users) {
      const items = s.expenses.filter((e) => e.user_id === u.id);
      lines.push(
        '',
        row(`פירוט: ${u.name}`, `תקציב ${u.budget_total}`, `הוצא ${u.spent}`, `נותר ${u.remaining}`),
        row('תאריך', 'קטגוריה', 'סכום', 'הערה'),
        ...items.map((e) => row(e.created_at, e.category_name, e.amount, e.note))
      );
      if (items.length === 0) lines.push(row('אין הוצאות'));
    }

    res.set({
      'Content-Type': 'text/csv; charset=utf-8',
      'Content-Disposition': `attachment; filename="report-${week}.csv"`,
    });
    res.send('﻿' + lines.join('\r\n'));
  }));

  // דוח שבועי כעמוד HTML מעוצב וניתן להדפסה / שמירה כ-PDF.
  app.get('/api/report.html', wrap(async (req, res) => {
    const week = req.query.week ?? weekStart();
    if (!isValidDateStr(week)) return res.status(400).json({ error: 'תאריך שבוע לא תקין' });
    res.set('Content-Type', 'text/html; charset=utf-8');
    res.send(renderReportHtml(await stateForWeek(week)));
  }));

  // טיפול מרוכז בשגיאות לא צפויות.
  app.use((err, req, res, next) => {
    console.error(err);
    res.status(500).json({ error: 'שגיאת שרת פנימית' });
  });

  return app;
}

// ----- בניית דוח HTML מעוצב -----
function renderReportHtml(s) {
  const esc = (v) =>
    String(v ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const nis = (n) => '₪' + Number(n).toLocaleString('he-IL', { maximumFractionDigits: 2 });
  const fmtDate = (iso) => new Date(`${iso}T00:00:00`).toLocaleDateString('he-IL', { day: 'numeric', month: 'long', year: 'numeric' });
  const fmtDT = (iso) => new Date(iso.replace(' ', 'T') + 'Z').toLocaleString('he-IL', { day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit' });
  const pct = (v) => (s.household.spent > 0 ? (v / s.household.spent) * 100 : 0);
  const PALETTE = ['#3d4a2c', '#8b9a5b', '#b5894a', '#6b8e7a', '#c0603f', '#a6a15c', '#7c6a9c', '#9b9684'];

  const catRows = s.byCategory
    .map((c, i) => `
      <tr>
        <td><span class="dot" style="background:${PALETTE[i % PALETTE.length]}"></span>${esc(c.name)}</td>
        <td class="num">${nis(c.amount)}</td>
        <td class="num">${Math.round(pct(c.amount))}%</td>
        <td class="num">${c.count}</td>
      </tr>`)
    .join('');

  const userSections = s.users
    .map((u) => {
      const items = s.expenses.filter((e) => e.user_id === u.id);
      const rows = items.length
        ? items.map((e) => `<tr><td>${fmtDT(e.created_at)}</td><td>${esc(e.category_name)}</td><td class="num">${nis(e.amount)}</td><td>${esc(e.note) || '—'}</td></tr>`).join('')
        : '<tr><td colspan="4" class="muted">אין הוצאות השבוע</td></tr>';
      return `
        <section class="user-block">
          <h2>${esc(u.name)}</h2>
          <div class="mini-summary">
            <span>תקציב: <b>${nis(u.budget_total)}</b>${u.carry ? ` (כולל העברה משבוע קודם)` : ``}</span>
            <span>הוצא: <b class="spent">${nis(u.spent)}</b></span>
            <span>נותר: <b class="rem">${nis(u.remaining)}</b></span>
          </div>
          <table>
            <thead><tr><th>מתי</th><th>קטגוריה</th><th>סכום</th><th>הערה</th></tr></thead>
            <tbody>${rows}</tbody>
          </table>
        </section>`;
    })
    .join('');

  return `<!DOCTYPE html>
<html lang="he" dir="rtl"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>דוח הוצאות ${esc(s.week.start)}</title>
<style>
  :root{--ink:#2c3220;--muted:#9b9684;--line:#e7e3d6;--brand:#3d4a2c;--sage:#8b9a5b;--bg:#f3f0e7;--card:#fbf9f3;--spent:#b5654a;--rem:#5e7d43}
  *{box-sizing:border-box}
  body{margin:0;background:var(--bg);color:var(--ink);font-family:"Segoe UI","Noto Sans Hebrew",Arial,sans-serif;line-height:1.6;padding:24px}
  .sheet{max-width:820px;margin:0 auto;background:var(--card);border-radius:20px;padding:32px;box-shadow:0 6px 24px rgba(60,60,40,.08);overflow:hidden}
  header{border-bottom:2px solid var(--brand);padding-bottom:16px;margin-bottom:24px;display:flex;justify-content:space-between;align-items:flex-end;flex-wrap:wrap;gap:8px}
  h1{margin:0;font-size:1.7rem;color:var(--brand)}
  .sub{color:var(--muted);font-size:.95rem}
  /* auto-fit + minmax כדי שהכרטיסים ירדו לשורה נוספת במסך צר במקום לגלוש */
  .cards{display:grid;grid-template-columns:repeat(auto-fit,minmax(96px,1fr));gap:10px;margin-bottom:28px}
  .kpi{background:var(--bg);border-radius:14px;padding:16px;text-align:center;min-width:0}
  .kpi .l{font-size:.82rem;color:var(--muted)}
  .kpi .v{font-size:1.6rem;font-weight:800;overflow-wrap:anywhere}
  .kpi .v.spent{color:var(--spent)} .kpi .v.rem{color:var(--rem)}
  h2{font-size:1.15rem;color:var(--brand);margin:0 0 10px;border-inline-start:4px solid var(--sage);padding-inline-start:10px}
  table{width:100%;border-collapse:collapse;margin-bottom:8px;font-size:.92rem}
  th,td{text-align:right;padding:9px 8px;border-bottom:1px solid var(--line)}
  th{color:var(--muted);font-weight:600;font-size:.82rem}
  td.num,th.num{text-align:left;font-variant-numeric:tabular-nums;white-space:nowrap}
  .dot{display:inline-block;width:10px;height:10px;border-radius:50%;margin-inline-start:8px;vertical-align:middle}
  .user-block{margin-top:26px}
  .mini-summary{display:flex;gap:18px;flex-wrap:wrap;color:var(--muted);font-size:.9rem;margin-bottom:8px}
  .mini-summary b{color:var(--ink)} .mini-summary .spent{color:var(--spent)} .mini-summary .rem{color:var(--rem)}
  .muted{color:var(--muted);text-align:center}
  .print-btn{display:inline-block;margin:0 auto 20px;background:var(--brand);color:#fff;border:none;padding:11px 22px;border-radius:999px;font-size:1rem;cursor:pointer;font-family:inherit}
  .toolbar{text-align:center}
  @media (max-width:560px){
    body{padding:12px}
    .sheet{padding:18px;border-radius:16px}
    h1{font-size:1.35rem}
    .kpi{padding:11px 6px}
    .kpi .l{font-size:.72rem}
    .kpi .v{font-size:1.05rem}
    table{font-size:.85rem}
    th,td{padding:7px 5px}
  }
  @media print{body{background:#fff;padding:0}.sheet{box-shadow:none;border-radius:0;max-width:none}.no-print{display:none}}
</style></head>
<body>
  <div class="toolbar no-print"><button class="print-btn" onclick="window.print()">🖨️ הדפסה / שמירה כ-PDF</button></div>
  <div class="sheet">
    <header>
      <div><h1>דוח הוצאות שבועי</h1><div class="sub">${fmtDate(s.week.start)} – ${fmtDate(s.week.end)}</div></div>
      <div class="sub">הופק: ${new Date().toLocaleDateString('he-IL')}</div>
    </header>
    <div class="cards">
      <div class="kpi"><div class="l">תקציב</div><div class="v">${nis(s.household.budget)}</div></div>
      <div class="kpi"><div class="l">סך הוצאות</div><div class="v spent">${nis(s.household.spent)}</div></div>
      <div class="kpi"><div class="l">נותר</div><div class="v rem">${nis(s.household.remaining)}</div></div>
    </div>
    <h2>פילוח לפי קטגוריה</h2>
    <table>
      <thead><tr><th>קטגוריה</th><th class="num">סכום</th><th class="num">אחוז</th><th class="num">הוצאות</th></tr></thead>
      <tbody>${catRows || '<tr><td colspan="4" class="muted">אין הוצאות השבוע</td></tr>'}</tbody>
    </table>
    ${userSections}
  </div>
</body></html>`;
}
