import express from 'express';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';
import { weekStart, weekEnd, isValidDateStr } from './week.js';

const __dirname = dirname(fileURLToPath(import.meta.url));

// בונה את אפליקציית ה-Express סביב חיבור DB נתון (מאפשר בדיקות עם DB בזיכרון).
export function createApp(db) {
  const app = express();
  app.use(express.json());
  app.use(express.static(join(__dirname, '..', 'public')));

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

  // ----- שאילתות מוכנות -----
  const q = {
    users: db.prepare('SELECT id, name, weekly_budget FROM users ORDER BY id'),
    user: db.prepare('SELECT id, name, weekly_budget FROM users WHERE id = ?'),
    updateUser: db.prepare('UPDATE users SET name = ?, weekly_budget = ? WHERE id = ?'),
    categories: db.prepare('SELECT id, name FROM categories ORDER BY name'),
    category: db.prepare('SELECT id, name FROM categories WHERE id = ?'),
    addCategory: db.prepare('INSERT INTO categories (name) VALUES (?)'),
    addExpense: db.prepare(
      'INSERT INTO expenses (user_id, category_id, amount, note, week_start) VALUES (?, ?, ?, ?, ?)'
    ),
    expense: db.prepare('SELECT * FROM expenses WHERE id = ?'),
    deleteExpense: db.prepare('DELETE FROM expenses WHERE id = ?'),
    weekExpenses: db.prepare(`
      SELECT e.id, e.user_id, e.category_id, e.amount, e.note, e.created_at,
             u.name AS user_name, c.name AS category_name
      FROM expenses e
      JOIN users u ON u.id = e.user_id
      JOIN categories c ON c.id = e.category_id
      WHERE e.week_start = ?
      ORDER BY e.created_at DESC, e.id DESC
    `),
    weeks: db.prepare('SELECT DISTINCT week_start FROM expenses ORDER BY week_start DESC'),
  };

  const round2 = (n) => Math.round(n * 100) / 100;

  function stateForWeek(week) {
    const currentWeek = weekStart();
    const expenses = q.weekExpenses.all(week);
    const users = q.users.all().map((u) => {
      const spent = round2(
        expenses.filter((e) => e.user_id === u.id).reduce((sum, e) => sum + e.amount, 0)
      );
      return { ...u, spent, remaining: round2(u.weekly_budget - spent) };
    });
    const household = {
      budget: round2(users.reduce((s, u) => s + u.weekly_budget, 0)),
      spent: round2(users.reduce((s, u) => s + u.spent, 0)),
    };
    household.remaining = round2(household.budget - household.spent);

    return {
      week: { start: week, end: weekEnd(week), isCurrent: week === currentWeek },
      currentWeek,
      users,
      household,
      categories: q.categories.all(),
      expenses,
      weeks: [...new Set([currentWeek, ...q.weeks.all().map((w) => w.week_start)])],
    };
  }

  // ----- API -----

  // מצב מלא של שבוע (ברירת מחדל: השבוע הנוכחי).
  app.get('/api/state', (req, res) => {
    const week = req.query.week ?? weekStart();
    if (!isValidDateStr(week)) return res.status(400).json({ error: 'תאריך שבוע לא תקין' });
    res.json(stateForWeek(week));
  });

  // הוספת הוצאה - תמיד נרשמת לשבוע הנוכחי.
  app.post('/api/expenses', (req, res) => {
    const { user_id, category_id, amount, note } = req.body ?? {};
    const numAmount = Number(amount);
    if (!q.user.get(user_id)) return res.status(400).json({ error: 'משתמש לא קיים' });
    if (!q.category.get(category_id)) return res.status(400).json({ error: 'קטגוריה לא קיימת' });
    if (!Number.isFinite(numAmount) || numAmount <= 0) {
      return res.status(400).json({ error: 'סכום ההוצאה חייב להיות מספר חיובי' });
    }
    const info = q.addExpense.run(
      user_id,
      category_id,
      round2(numAmount),
      String(note ?? '').trim().slice(0, 200),
      weekStart()
    );
    broadcast();
    res.status(201).json({ id: info.lastInsertRowid });
  });

  // מחיקת הוצאה (תיקון טעות הקלדה).
  app.delete('/api/expenses/:id', (req, res) => {
    const expense = q.expense.get(req.params.id);
    if (!expense) return res.status(404).json({ error: 'הוצאה לא נמצאה' });
    q.deleteExpense.run(req.params.id);
    broadcast();
    res.json({ ok: true });
  });

  // הוספת קטגוריה חדשה.
  app.post('/api/categories', (req, res) => {
    const name = String(req.body?.name ?? '').trim();
    if (!name) return res.status(400).json({ error: 'יש להזין שם קטגוריה' });
    if (name.length > 40) return res.status(400).json({ error: 'שם קטגוריה ארוך מדי' });
    try {
      const info = q.addCategory.run(name);
      broadcast();
      res.status(201).json({ id: info.lastInsertRowid, name });
    } catch (e) {
      if (String(e.message).includes('UNIQUE')) {
        return res.status(409).json({ error: 'קטגוריה בשם זה כבר קיימת' });
      }
      throw e;
    }
  });

  // עדכון שם / תקציב שבועי של משתמש.
  app.put('/api/users/:id', (req, res) => {
    const user = q.user.get(req.params.id);
    if (!user) return res.status(404).json({ error: 'משתמש לא נמצא' });
    const name = req.body?.name !== undefined ? String(req.body.name).trim() : user.name;
    const budget =
      req.body?.weekly_budget !== undefined ? Number(req.body.weekly_budget) : user.weekly_budget;
    if (!name || name.length > 40) return res.status(400).json({ error: 'שם משתמש לא תקין' });
    if (!Number.isFinite(budget) || budget < 0) {
      return res.status(400).json({ error: 'תקציב שבועי חייב להיות מספר אי-שלילי' });
    }
    q.updateUser.run(name, round2(budget), user.id);
    broadcast();
    res.json({ ok: true });
  });

  // דוח שבועי כקובץ CSV (נפתח באקסל, כולל BOM לעברית).
  app.get('/api/report.csv', (req, res) => {
    const week = req.query.week ?? weekStart();
    if (!isValidDateStr(week)) return res.status(400).json({ error: 'תאריך שבוע לא תקין' });
    const state = stateForWeek(week);

    const escape = (v) => `"${String(v).replaceAll('"', '""')}"`;
    const lines = [
      ['תאריך', 'משתמש', 'קטגוריה', 'סכום', 'הערה'].map(escape).join(','),
      ...state.expenses.map((e) =>
        [e.created_at, e.user_name, e.category_name, e.amount, e.note].map(escape).join(',')
      ),
      '',
      ...state.users.map((u) =>
        [`סה"כ ${u.name}`, '', '', u.spent, `נשאר: ${u.remaining}`].map(escape).join(',')
      ),
      [`סה"כ משק הבית`, '', '', state.household.spent, `נשאר: ${state.household.remaining}`]
        .map(escape)
        .join(','),
    ];

    res.set({
      'Content-Type': 'text/csv; charset=utf-8',
      'Content-Disposition': `attachment; filename="report-${week}.csv"`,
    });
    res.send('﻿' + lines.join('\r\n'));
  });

  return app;
}
