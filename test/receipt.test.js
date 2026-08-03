import { test } from 'node:test';
import assert from 'node:assert/strict';
import { parseTransactions, extractAmount, extractDate } from '../src/receipt.js';
import { canonicalCategory, guessCategory, categoryIcon } from '../src/merchants.js';

const TODAY = new Date('2026-08-03T12:00:00Z');

test('extractAmount מזהה פורמטים שונים של סכום', () => {
  assert.equal(extractAmount('₪45.90'), 45.9);
  assert.equal(extractAmount('45.90 ₪'), 45.9);
  assert.equal(extractAmount('-₪120'), 120);
  assert.equal(extractAmount('₪1,234.50'), 1234.5);
  assert.equal(extractAmount('238 ש"ח'), 238);
  assert.equal(extractAmount('שופרסל דיל'), null);
  assert.equal(extractAmount('₪0'), null, 'סכום אפס אינו עסקה');
});

test('extractDate מזהה תאריכים בפורמטים שונים', () => {
  assert.equal(extractDate('01/08/2026', TODAY), '2026-08-01');
  assert.equal(extractDate('1.8.26', TODAY), '2026-08-01');
  assert.equal(extractDate('1 באוגוסט 2026', TODAY), '2026-08-01');
  assert.equal(extractDate('28.7', TODAY), '2026-07-28');
  assert.equal(extractDate('היום', TODAY), '2026-08-03');
  assert.equal(extractDate('אתמול', TODAY), '2026-08-02');
  assert.equal(extractDate('שופרסל', TODAY), null);
});

test('parseTransactions מנתח צילום מסך טיפוסי של Apple Pay', () => {
  const text = `
    Apple Pay
    העסקאות האחרונות
    שופרסל דיל
    ₪238.00
    1 באוגוסט
    ויזה •••• 1234
    פז יעלים
    ₪150.50
    28.7
    אושר
  `;
  const rows = parseTransactions(text, TODAY);
  assert.equal(rows.length, 2);
  assert.equal(rows[0].merchant, 'שופרסל דיל');
  assert.equal(rows[0].amount, 238);
  assert.equal(rows[0].date, '2026-08-01');
  assert.equal(rows[1].merchant, 'פז יעלים');
  assert.equal(rows[1].amount, 150.5);
  assert.equal(rows[1].date, '2026-07-28');
});

test('parseTransactions מתמודד עם שם וסכום באותה שורה', () => {
  const rows = parseTransactions('ארומה תל אביב ₪32.00\n03/08/2026', TODAY);
  assert.equal(rows.length, 1);
  assert.equal(rows[0].merchant, 'ארומה תל אביב');
  assert.equal(rows[0].amount, 32);
  assert.equal(rows[0].date, '2026-08-03');
});

test('parseTransactions מתעלם משורות רעש (כרטיס, סטטוס)', () => {
  const rows = parseTransactions('כרטיס אשראי\n•••• 5678\nאושר\nרמי לוי\n₪89.90', TODAY);
  assert.equal(rows.length, 1);
  assert.equal(rows[0].merchant, 'רמי לוי');
});

test('parseTransactions מחזיר רשימה ריקה לטקסט ללא סכומים', () => {
  assert.deepEqual(parseTransactions('שלום עולם\nאין כאן כלום', TODAY), []);
  assert.deepEqual(parseTransactions('', TODAY), []);
});

test('canonicalCategory מזהה בתי עסק מוכרים', () => {
  assert.equal(canonicalCategory('שופרסל דיל רמת גן'), 'מזון וסופר');
  assert.equal(canonicalCategory('פז יעלים'), 'תחבורה ודלק');
  assert.equal(canonicalCategory('ארומה תל אביב'), 'בילויים');
  assert.equal(canonicalCategory('ZARA HOME'), 'קניות');
  assert.equal(canonicalCategory('סופר פארם'), 'בריאות');
  assert.equal(canonicalCategory('עסק אלמוני כלשהו'), null);
});

test('canonicalCategory מעדיף התאמה ספציפית יותר', () => {
  // "סופר פארם" מכיל גם "סופר" (מזון) - צריך לנצח בריאות כי המילה ארוכה יותר
  assert.equal(canonicalCategory('סופר פארם דיזנגוף'), 'בריאות');
});

test('guessCategory מתאים לקטגוריות שקיימות אצל המשתמש', () => {
  const cats = [
    { id: 1, name: 'מזון וסופר' },
    { id: 2, name: 'פארם וטואלטיקה' },
    { id: 3, name: 'אחר' },
  ];
  const sup = guessCategory('שופרסל', cats);
  assert.equal(sup.category.id, 1);
  assert.equal(sup.matched, true);

  // "בריאות" לא קיימת, אבל "פארם וטואלטיקה" מתאימה דרך שם נרדף
  const pharm = guessCategory('סופר פארם', cats);
  assert.equal(pharm.category.id, 2);
  assert.equal(pharm.matched, true);

  // בית עסק לא מוכר -> אחר, ומסומן כלא-מזוהה
  const unknown = guessCategory('חנות אלמונית 123', cats);
  assert.equal(unknown.category.id, 3);
  assert.equal(unknown.matched, false);
});

test('guessCategory עמיד לרשימת קטגוריות ריקה', () => {
  const r = guessCategory('שופרסל', []);
  assert.equal(r.category, null);
  assert.equal(r.matched, false);
});

test('categoryIcon מחזיר אייקון לפי שם הקטגוריה', () => {
  assert.equal(categoryIcon('מזון וסופר'), '🛒');
  assert.equal(categoryIcon('תחבורה ודלק'), '⛽');
  assert.equal(categoryIcon('פארם וטואלטיקה'), '💊');
  assert.equal(categoryIcon('קטגוריה מומצאת'), '🏷️');
});
