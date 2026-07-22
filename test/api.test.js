import { test } from 'node:test';
import assert from 'node:assert/strict';
import { openDb } from '../src/db.js';
import { createApp } from '../src/app.js';
import { weekStart } from '../src/week.js';

// מרים את האפליקציה על פורט אקראי מול DB בזיכרון, ומחזיר עוזר fetch + כיבוי.
async function boot() {
  const db = openDb(':memory:');
  const app = createApp(db);
  const server = await new Promise((resolve) => {
    const s = app.listen(0, () => resolve(s));
  });
  const base = `http://127.0.0.1:${server.address().port}`;
  const call = async (path, options) => {
    const res = await fetch(base + path, {
      headers: { 'Content-Type': 'application/json' },
      ...options,
    });
    const body = await res.json().catch(() => ({}));
    return { status: res.status, body };
  };
  return { call, base, close: () => new Promise((r) => server.close(() => (db.close(), r()))) };
}

test('מצב התחלתי: שני משתמשים, תקציב מלא, בלי הוצאות', async () => {
  const app = await boot();
  try {
    const { status, body } = await app.call('/api/state');
    assert.equal(status, 200);
    assert.equal(body.users.length, 2);
    assert.equal(body.household.budget, 2000);
    assert.equal(body.household.spent, 0);
    assert.equal(body.household.remaining, 2000);
    assert.equal(body.expenses.length, 0);
    assert.ok(body.categories.length >= 1);
    assert.equal(body.week.isCurrent, true);
  } finally {
    await app.close();
  }
});

test('הוספת הוצאה מורידה מהמשתמש ומהסך הכללי', async () => {
  const app = await boot();
  try {
    const { body: init } = await app.call('/api/state');
    const cat = init.categories[0].id;

    const created = await app.call('/api/expenses', {
      method: 'POST',
      body: JSON.stringify({ user_id: 1, category_id: cat, amount: 150.5, note: 'סופר' }),
    });
    assert.equal(created.status, 201);

    const { body } = await app.call('/api/state');
    const user1 = body.users.find((u) => u.id === 1);
    const user2 = body.users.find((u) => u.id === 2);
    assert.equal(user1.spent, 150.5);
    assert.equal(user1.remaining, 849.5);
    assert.equal(user2.spent, 0, 'הוצאה של משתמש אחד לא משפיעה על השני');
    assert.equal(body.household.spent, 150.5);
    assert.equal(body.household.remaining, 1849.5);
  } finally {
    await app.close();
  }
});

test('דחיית סכום לא חוקי', async () => {
  const app = await boot();
  try {
    const { body: init } = await app.call('/api/state');
    const cat = init.categories[0].id;
    for (const amount of [0, -5, 'abc']) {
      const res = await app.call('/api/expenses', {
        method: 'POST',
        body: JSON.stringify({ user_id: 1, category_id: cat, amount }),
      });
      assert.equal(res.status, 400, `סכום ${amount} אמור להידחות`);
    }
  } finally {
    await app.close();
  }
});

test('מחיקת הוצאה מחזירה את היתרה', async () => {
  const app = await boot();
  try {
    const { body: init } = await app.call('/api/state');
    const cat = init.categories[0].id;
    const created = await app.call('/api/expenses', {
      method: 'POST',
      body: JSON.stringify({ user_id: 2, category_id: cat, amount: 80 }),
    });
    const del = await app.call(`/api/expenses/${created.body.id}`, { method: 'DELETE' });
    assert.equal(del.status, 200);
    const { body } = await app.call('/api/state');
    assert.equal(body.household.spent, 0);
  } finally {
    await app.close();
  }
});

test('הוספת קטגוריה, ודחיית כפילות', async () => {
  const app = await boot();
  try {
    const ok = await app.call('/api/categories', { method: 'POST', body: JSON.stringify({ name: 'חופשה' }) });
    assert.equal(ok.status, 201);
    const dup = await app.call('/api/categories', { method: 'POST', body: JSON.stringify({ name: 'חופשה' }) });
    assert.equal(dup.status, 409);
    const empty = await app.call('/api/categories', { method: 'POST', body: JSON.stringify({ name: '  ' }) });
    assert.equal(empty.status, 400);
  } finally {
    await app.close();
  }
});

test('עדכון תקציב שבועי משנה את היתרה', async () => {
  const app = await boot();
  try {
    const upd = await app.call('/api/users/1', { method: 'PUT', body: JSON.stringify({ weekly_budget: 1500 }) });
    assert.equal(upd.status, 200);
    const { body } = await app.call('/api/state');
    assert.equal(body.users.find((u) => u.id === 1).weekly_budget, 1500);
    assert.equal(body.household.budget, 2500);
    const bad = await app.call('/api/users/1', { method: 'PUT', body: JSON.stringify({ weekly_budget: -1 }) });
    assert.equal(bad.status, 400);
  } finally {
    await app.close();
  }
});

test('הוצאה נרשמת לשבוע הנוכחי; שבוע אחר ריק', async () => {
  const app = await boot();
  try {
    const { body: init } = await app.call('/api/state');
    await app.call('/api/expenses', {
      method: 'POST',
      body: JSON.stringify({ user_id: 1, category_id: init.categories[0].id, amount: 100 }),
    });
    // שבוע עתידי כלשהו — צריך להיות ריק (הדגמת "איפוס" בתחילת שבוע חדש)
    const otherWeek = '2000-01-02'; // יום ראשon
    const { body } = await app.call(`/api/state?week=${otherWeek}`);
    assert.equal(body.household.spent, 0);
    assert.equal(body.expenses.length, 0);
  } finally {
    await app.close();
  }
});

test('דוח CSV מכיל BOM וכותרות בעברית', async () => {
  const app = await boot();
  try {
    const { body: init } = await app.call('/api/state');
    await app.call('/api/expenses', {
      method: 'POST',
      body: JSON.stringify({ user_id: 1, category_id: init.categories[0].id, amount: 42, note: 'בדיקה' }),
    });
    const res = await fetch(`${app.base}/api/report.csv?week=${weekStart()}`);
    assert.equal(res.status, 200);
    assert.match(res.headers.get('content-type'), /text\/csv/);
    // בודקים בתים גולמיים: fetch.text() מסיר BOM מוביל, לכן משווים ישירות.
    const bytes = new Uint8Array(await res.arrayBuffer());
    assert.deepEqual([...bytes.slice(0, 3)], [0xef, 0xbb, 0xbf], 'CSV מתחיל ב-BOM לעברית באקסל');
    const text = new TextDecoder('utf-8').decode(bytes);
    assert.ok(text.includes('קטגוריה'));
    assert.ok(text.includes('42'));
  } finally {
    await app.close();
  }
});
