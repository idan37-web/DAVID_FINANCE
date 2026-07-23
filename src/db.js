import { createClient } from '@libsql/client';
import { mkdirSync } from 'node:fs';
import { dirname } from 'node:path';

const DEFAULT_WEEKLY_BUDGET = 1000;

const SEED_USERS = [
  { id: 1, name: 'משתמש א׳' },
  { id: 2, name: 'משתמש ב׳' },
];

const SEED_CATEGORIES = ['מזון וסופר', 'תחבורה ודלק', 'בילויים', 'קניות', 'בריאות', 'אחר'];

// פותח חיבור לבסיס הנתונים בשני מצבים:
// 1. ענן (Turso): כאשר LIBSQL_URL מוגדר (libsql://...) - הנתונים שורדים
//    גם כשהשרת עצמו נמחק ומוקם מחדש (למשל בתוכנית החינמית של Render).
// 2. קובץ מקומי: ברירת מחדל לפיתוח ולבדיקות.
export async function openDb(url = process.env.LIBSQL_URL || 'file:data/finance.db') {
  if (url.startsWith('file:') && !url.includes(':memory:')) {
    mkdirSync(dirname(url.slice('file:'.length)), { recursive: true });
  }

  const client = createClient({
    url,
    authToken: process.env.LIBSQL_AUTH_TOKEN,
  });

  await client.batch(
    [
      `CREATE TABLE IF NOT EXISTS users (
        id INTEGER PRIMARY KEY,
        name TEXT NOT NULL,
        weekly_budget REAL NOT NULL DEFAULT ${DEFAULT_WEEKLY_BUDGET}
          CHECK (weekly_budget >= 0)
      )`,
      `CREATE TABLE IF NOT EXISTS categories (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        name TEXT NOT NULL UNIQUE
      )`,
      `CREATE TABLE IF NOT EXISTS expenses (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        user_id INTEGER NOT NULL REFERENCES users(id),
        category_id INTEGER NOT NULL REFERENCES categories(id),
        amount REAL NOT NULL CHECK (amount > 0),
        note TEXT NOT NULL DEFAULT '',
        week_start TEXT NOT NULL,
        created_at TEXT NOT NULL DEFAULT (datetime('now'))
      )`,
      `CREATE INDEX IF NOT EXISTS idx_expenses_week ON expenses(week_start)`,
      `CREATE INDEX IF NOT EXISTS idx_expenses_user_week ON expenses(user_id, week_start)`,
      // "צילום" של התקציב לכל שבוע: כך שבוע עבר מוצג לפי התקציב שהיה בו,
      // גם אם התקציב שונה מאז.
      `CREATE TABLE IF NOT EXISTS week_budgets (
        week_start TEXT NOT NULL,
        user_id INTEGER NOT NULL REFERENCES users(id),
        budget REAL NOT NULL,
        PRIMARY KEY (week_start, user_id)
      )`,
      // הגדרות כלליות של משק הבית (מפתח/ערך), למשל העברת יתרה בין שבועות.
      `CREATE TABLE IF NOT EXISTS settings (
        key TEXT PRIMARY KEY,
        value TEXT NOT NULL
      )`,
    ],
    'write'
  );

  await client.batch(
    [
      ...SEED_USERS.map((u) => ({
        sql: 'INSERT OR IGNORE INTO users (id, name) VALUES (?, ?)',
        args: [u.id, u.name],
      })),
      ...SEED_CATEGORIES.map((c) => ({
        sql: 'INSERT OR IGNORE INTO categories (name) VALUES (?)',
        args: [c],
      })),
    ],
    'write'
  );

  // עוטף את הלקוח בממשק קטן ונוח: all / get / run.
  return {
    async all(sql, args = []) {
      const rs = await client.execute({ sql, args });
      return rs.rows;
    },
    async get(sql, args = []) {
      const rs = await client.execute({ sql, args });
      return rs.rows[0];
    },
    async run(sql, args = []) {
      const rs = await client.execute({ sql, args });
      return { lastInsertRowid: rs.lastInsertRowid ? Number(rs.lastInsertRowid) : undefined };
    },
    close() {
      client.close();
    },
  };
}
