import { test } from 'node:test';
import assert from 'node:assert/strict';
import { openDb } from '../src/db.js';
import { createApp } from '../src/app.js';
import { weekStart, addDays } from '../src/week.js';

// מרים את האפליקציה על פורט אקראי מול DB בזיכרון, ומחזיר עוזר fetch + כיבוי.
async function boot() {
  const db = await openDb(':memory:');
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
  return { call, base, db, close: () => new Promise((r) => server.close(() => (db.close(), r()))) };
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
    // שדות חדשים לגרפים
    assert.deepEqual(body.byCategory, []);
    assert.equal(body.trend.length, 8, 'מגמה של 8 שבועות');
    assert.equal(body.trend.at(-1).total, 0);
  } finally {
    await app.close();
  }
});

test('פילוח קטגוריות ומגמה מתעדכנים אחרי הוצאה', async () => {
  const app = await boot();
  try {
    const { body: init } = await app.call('/api/state');
    const [cat1, cat2] = init.categories;
    await app.call('/api/expenses', { method: 'POST', body: JSON.stringify({ user_id: 1, category_id: cat1.id, amount: 100 }) });
    await app.call('/api/expenses', { method: 'POST', body: JSON.stringify({ user_id: 2, category_id: cat1.id, amount: 50 }) });
    await app.call('/api/expenses', { method: 'POST', body: JSON.stringify({ user_id: 1, category_id: cat2.id, amount: 30 }) });

    const { body } = await app.call('/api/state');
    assert.equal(body.byCategory.length, 2);
    assert.equal(body.byCategory[0].name, cat1.name, 'הקטגוריה הגדולה ביותר ראשונה');
    assert.equal(body.byCategory[0].amount, 150);
    assert.equal(body.byCategory[0].count, 2);
    assert.equal(body.trend.at(-1).total, 180, 'סך המגמה לשבוע הנוכחי');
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
    assert.ok(text.includes('סיכום משק הבית'), 'הדוח מאורגן בסקשנים');
    assert.ok(text.includes('פילוח לפי קטגוריה'));
  } finally {
    await app.close();
  }
});

test('דוח HTML מעוצב מוחזר עם הנתונים', async () => {
  const app = await boot();
  try {
    const { body: init } = await app.call('/api/state');
    await app.call('/api/expenses', {
      method: 'POST',
      body: JSON.stringify({ user_id: 1, category_id: init.categories[0].id, amount: 77, note: 'בדיקת HTML' }),
    });
    const res = await fetch(`${app.base}/api/report.html?week=${weekStart()}`);
    assert.equal(res.status, 200);
    assert.match(res.headers.get('content-type'), /text\/html/);
    const html = await res.text();
    assert.ok(html.includes('דוח הוצאות שבועי'));
    assert.ok(html.includes('פילוח לפי קטגוריה'));
    assert.ok(html.includes('בדיקת HTML'));
    assert.ok(html.includes('window.print'), 'כולל כפתור הדפסה');
  } finally {
    await app.close();
  }
});

test('דוח עם תאריך שבוע לא תקין נדחה', async () => {
  const app = await boot();
  try {
    const csv = await fetch(`${app.base}/api/report.csv?week=bad`);
    assert.equal(csv.status, 400);
    const html = await fetch(`${app.base}/api/report.html?week=bad`);
    assert.equal(html.status, 400);
  } finally {
    await app.close();
  }
});

test('העברת יתרה (carry-over): כבוי כברירת מחדל, ומחושב נכון כשמדליקים', async () => {
  const app = await boot();
  try {
    const lastWeek = addDays(weekStart(), -7);
    // הוצאה "היסטורית" של 400 ₪ למשתמש 1 בשבוע שעבר (ישירות ב-DB)
    await app.db.run(
      "INSERT INTO expenses (user_id, category_id, amount, note, week_start) VALUES (1, 1, 400, '', ?)",
      [lastWeek]
    );

    // כבוי: התקציב השבועי נשאר הבסיס בלבד
    let { body } = await app.call('/api/state');
    assert.equal(body.settings.carry_over, false);
    assert.equal(body.users.find((u) => u.id === 1).budget_total, 1000);
    assert.equal(body.users.find((u) => u.id === 1).carry, 0);

    // מדליקים: יתרת שבוע שעבר מצטרפת לתקציב השבוע
    const upd = await app.call('/api/settings', { method: 'PUT', body: JSON.stringify({ carry_over: true }) });
    assert.equal(upd.status, 200);
    ({ body } = await app.call('/api/state'));
    const u1 = body.users.find((u) => u.id === 1);
    const u2 = body.users.find((u) => u.id === 2);
    assert.equal(u1.carry, 600, 'משתמש 1: 1000 - 400 = 600 עוברים');
    assert.equal(u1.budget_total, 1600);
    assert.equal(u2.carry, 1000, 'משתמש 2 לא הוציא כלום - כל התקציב עובר');
    assert.equal(u2.budget_total, 2000);
    assert.equal(body.household.budget, 3600);

    // ערך לא תקין נדחה
    const bad = await app.call('/api/settings', { method: 'PUT', body: JSON.stringify({ carry_over: 'yes' }) });
    assert.equal(bad.status, 400);
  } finally {
    await app.close();
  }
});

test('השוואה לשבוע קודם והיסטוריה', async () => {
  const app = await boot();
  try {
    const { body: init } = await app.call('/api/state');
    const [cat1, cat2] = init.categories;
    const lastWeek = addDays(weekStart(), -7);
    await app.db.run(
      "INSERT INTO expenses (user_id, category_id, amount, note, week_start) VALUES (1, ?, 300, '', ?)",
      [cat1.id, lastWeek]
    );
    await app.db.run(
      "INSERT INTO expenses (user_id, category_id, amount, note, week_start) VALUES (2, ?, 100, '', ?)",
      [cat2.id, lastWeek]
    );
    await app.call('/api/expenses', {
      method: 'POST',
      body: JSON.stringify({ user_id: 1, category_id: cat1.id, amount: 150 }),
    });

    const { body } = await app.call('/api/state');
    assert.equal(body.comparison.previousWeek, lastWeek);
    assert.equal(body.comparison.total.previous, 400);
    assert.equal(body.comparison.total.current, 150);
    const row = body.comparison.categories.find((c) => c.name === cat1.name);
    assert.equal(row.previous, 300);
    assert.equal(row.current, 150);

    assert.equal(body.history.length, 1, 'ההיסטוריה כוללת רק שבועות קודמים');
    assert.equal(body.history[0].week, lastWeek);
    assert.equal(body.history[0].spent, 400);
    assert.equal(body.history[0].budget, 2000);
    assert.equal(body.history[0].remaining, 1600);
  } finally {
    await app.close();
  }
});

test('תקציב של שבוע עבר מוקפא (snapshot) גם אם התקציב שונה מאז', async () => {
  const app = await boot();
  try {
    const lastWeek = addDays(weekStart(), -7);
    // בשבוע שעבר התקציב היה 800 לכל משתמש
    await app.db.run('INSERT INTO week_budgets (week_start, user_id, budget) VALUES (?, 1, 800)', [lastWeek]);
    await app.db.run('INSERT INTO week_budgets (week_start, user_id, budget) VALUES (?, 2, 800)', [lastWeek]);
    await app.db.run(
      "INSERT INTO expenses (user_id, category_id, amount, note, week_start) VALUES (1, 1, 100, '', ?)",
      [lastWeek]
    );

    const { body } = await app.call(`/api/state?week=${lastWeek}`);
    assert.equal(body.users.find((u) => u.id === 1).budget_total, 800, 'שבוע עבר לפי התקציב שהיה בו');
    assert.equal(body.users.find((u) => u.id === 1).remaining, 700);
    assert.equal(body.household.budget, 1600);

    // השבוע הנוכחי כן לפי התקציב העדכני
    const { body: cur } = await app.call('/api/state');
    assert.equal(cur.household.budget, 2000);
  } finally {
    await app.close();
  }
});

test('סריקת עסקאות: ניתוח טקסט והצעת קטגוריות', async () => {
  const app = await boot();
  try {
    const text = 'Apple Pay\nשופרסל דיל\n₪238.00\n1 באוגוסט\nגלעד ובניו\n₪50.00';
    const { status, body } = await app.call('/api/receipt/parse', {
      method: 'POST',
      body: JSON.stringify({ text }),
    });
    assert.equal(status, 200);
    assert.equal(body.items.length, 2);

    const sup = body.items[0];
    assert.equal(sup.merchant, 'שופרסל דיל');
    assert.equal(sup.amount, 238);
    assert.equal(sup.matched, true);
    assert.equal(sup.category_name, 'מזון וסופר');

    const unknown = body.items[1];
    assert.equal(unknown.matched, false);
    assert.equal(unknown.category_name, 'אחר', 'בית עסק לא מזוהה נופל ל"אחר"');

    // הקטגוריות מוחזרות עם אייקון לבחירה ידנית
    assert.ok(body.categories.every((c) => typeof c.icon === 'string' && c.icon.length > 0));
  } finally {
    await app.close();
  }
});

test('סריקה: טקסט ריק נדחה', async () => {
  const app = await boot();
  try {
    const r = await app.call('/api/receipt/parse', { method: 'POST', body: JSON.stringify({ text: '  ' }) });
    assert.equal(r.status, 400);
  } finally {
    await app.close();
  }
});

test('הוספה מרוכזת של הוצאות מהסריקה', async () => {
  const app = await boot();
  try {
    const { body: init } = await app.call('/api/state');
    const cat = init.categories[0].id;
    const r = await app.call('/api/expenses/bulk', {
      method: 'POST',
      body: JSON.stringify({
        user_id: 1,
        items: [
          { amount: 100, category_id: cat, note: 'שופרסל' },
          { amount: 50.5, category_id: cat, note: 'פז' },
          { amount: -5, category_id: cat, note: 'לא תקין' }, // מדולג
        ],
      }),
    });
    assert.equal(r.status, 201);
    assert.equal(r.body.added, 2, 'רק ההוצאות התקינות נוספו');

    const { body } = await app.call('/api/state');
    assert.equal(body.users.find((u) => u.id === 1).spent, 150.5);
    assert.equal(body.expenses.length, 2);
    assert.ok(body.expenses.some((e) => e.note === 'שופרסל'));
  } finally {
    await app.close();
  }
});

test('הוצאה סרוקה נרשמת לשבוע שבו בוצעה, לא לשבוע הנוכחי', async () => {
  const app = await boot();
  try {
    const { body: init } = await app.call('/api/state');
    const cat = init.categories[0].id;
    const cur = weekStart();
    const lastWeek = addDays(cur, -7);
    const twoWeeksAgo = addDays(cur, -14);

    const r = await app.call('/api/expenses/bulk', {
      method: 'POST',
      body: JSON.stringify({
        user_id: 1,
        items: [
          { amount: 100, category_id: cat, note: 'השבוע', date: cur },
          { amount: 50, category_id: cat, note: 'שבוע שעבר', date: lastWeek },
          { amount: 25, category_id: cat, note: 'לפני שבועיים', date: twoWeeksAgo },
          { amount: 10, category_id: cat, note: 'בלי תאריך' },
        ],
      }),
    });
    assert.equal(r.status, 201);
    assert.equal(r.body.added, 4);
    assert.equal(r.body.pastWeeks, 2, 'שתי הוצאות נכנסו לשבועות קודמים');

    // השבוע הנוכחי: רק ההוצאה של השבוע + זו בלי תאריך
    const { body: now } = await app.call('/api/state');
    assert.equal(now.household.spent, 110);
    assert.deepEqual(
      now.expenses.map((e) => e.note).sort(),
      ['בלי תאריך', 'השבוע']
    );

    // שבוע שעבר
    const { body: prev } = await app.call(`/api/state?week=${lastWeek}`);
    assert.equal(prev.household.spent, 50);
    assert.equal(prev.expenses[0].note, 'שבוע שעבר');
    // מועד העסקה משתקף גם בפירוט
    assert.ok(prev.expenses[0].created_at.startsWith(lastWeek));

    // לפני שבועיים
    const { body: older } = await app.call(`/api/state?week=${twoWeeksAgo}`);
    assert.equal(older.household.spent, 25);
  } finally {
    await app.close();
  }
});

test('תאריך עתידי או לא תקין נופל לשבוע הנוכחי', async () => {
  const app = await boot();
  try {
    const { body: init } = await app.call('/api/state');
    const cat = init.categories[0].id;
    const future = addDays(weekStart(), 21);

    const r = await app.call('/api/expenses/bulk', {
      method: 'POST',
      body: JSON.stringify({
        user_id: 1,
        items: [
          { amount: 30, category_id: cat, note: 'עתידי', date: future },
          { amount: 20, category_id: cat, note: 'זבל', date: 'לא-תאריך' },
        ],
      }),
    });
    assert.equal(r.status, 201);
    assert.equal(r.body.pastWeeks, 0);

    const { body } = await app.call('/api/state');
    assert.equal(body.household.spent, 50, 'שתיהן בשבוע הנוכחי');
  } finally {
    await app.close();
  }
});

test('הוספה מרוכזת: קלט לא תקין נדחה', async () => {
  const app = await boot();
  try {
    const empty = await app.call('/api/expenses/bulk', {
      method: 'POST',
      body: JSON.stringify({ user_id: 1, items: [] }),
    });
    assert.equal(empty.status, 400);

    const badUser = await app.call('/api/expenses/bulk', {
      method: 'POST',
      body: JSON.stringify({ user_id: 999, items: [{ amount: 10, category_id: 1 }] }),
    });
    assert.equal(badUser.status, 400);

    const allInvalid = await app.call('/api/expenses/bulk', {
      method: 'POST',
      body: JSON.stringify({ user_id: 1, items: [{ amount: 0, category_id: 1 }] }),
    });
    assert.equal(allInvalid.status, 400);
  } finally {
    await app.close();
  }
});

test('קטגוריות מוחזרות עם אייקון', async () => {
  const app = await boot();
  try {
    const { body } = await app.call('/api/state');
    const food = body.categories.find((c) => c.name === 'מזון וסופר');
    assert.equal(food.icon, '🛒');
  } finally {
    await app.close();
  }
});

test('עדכון שם משתמש נשמר', async () => {
  const app = await boot();
  try {
    const upd = await app.call('/api/users/1', { method: 'PUT', body: JSON.stringify({ name: 'דנה' }) });
    assert.equal(upd.status, 200);
    const { body } = await app.call('/api/state');
    assert.equal(body.users.find((u) => u.id === 1).name, 'דנה');
    assert.equal(body.users.find((u) => u.id === 1).weekly_budget, 1000, 'התקציב נשמר כשמעדכנים רק שם');
  } finally {
    await app.close();
  }
});
