import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';
import {
  parseTransactions,
  extractAmount,
  extractDate,
  extractOrderedAmounts,
  mergeTwoPass,
  mergeByPosition,
  detectCurrency,
} from '../src/receipt.js';
import { canonicalCategory, guessCategory, categoryIcon } from '../src/merchants.js';

const FIXTURES = join(dirname(fileURLToPath(import.meta.url)), 'fixtures');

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

test('extractAmount עמיד לספרות שה-OCR פיצל', () => {
  // התקלה שהתגלתה בפועל: "₪ 6 9.26" נקרא כ-6 במקום 69.26
  assert.equal(extractAmount('₪ 6 9.26'), 69.26);
  assert.equal(extractAmount('₪ 1 4.60'), 14.6);
  assert.equal(extractAmount('‏₪ 69.26'), 69.26, 'סימני כיווניות RTL');
  assert.equal(extractAmount('₪ 12 3.45'), 123.45);
  // לא ממציא מספר משרשור של שני סכומים
  assert.equal(extractAmount('₪10.00 ₪20.00'), 10);
});

test('extractDate מזהה ימי שבוע בעברית', () => {
  // 2026-08-03 הוא יום שני
  assert.equal(extractDate('יום שבת', TODAY), '2026-08-01');
  assert.equal(extractDate('יום שישי', TODAY), '2026-07-31');
  assert.equal(extractDate('יום שלישי', TODAY), '2026-07-28');
  assert.equal(extractDate('יום שני', TODAY), '2026-07-27', 'אותו יום = שבוע אחורה');
});

test('parseTransactions מנתח רשימת ארנק אמיתית (בתי עסק באנגלית)', () => {
  const text = `
    עסקאות אחרונות
    am:pm
    ₪ 69.26
    קרית אונו, מחוז תל אביב
    אתמול
    Baloona
    ₪ 45.00
    קרית אונו, מחוז תל אביב
    יום שבת
    Hen Ba Gina
    ₪ 56.00
    יום שבת
    Bella Market
    ₪ 14.80
    24.7.2026
  `;
  const rows = parseTransactions(text, TODAY);
  assert.equal(rows.length, 4, 'כל ארבע העסקאות נקלטות');
  assert.deepEqual(
    rows.map((r) => r.amount),
    [69.26, 45, 56, 14.8]
  );
  assert.equal(rows[0].merchant, 'am:pm');
  assert.equal(rows[0].date, '2026-08-02');
  assert.equal(rows[3].merchant, 'Bella Market');
  assert.equal(rows[3].date, '2026-07-24');
});

test('extractOrderedAmounts מחלץ סכומים ומדלג על תאריכים ורעש', () => {
  // "25.7.2026" הוא תאריך ולא סכום; "9.0.17" הוא רעש OCR
  const text = '1816\n69.26\n99.00 9.0.17\n25.7.2026\n14.60\n';
  assert.deepEqual(extractOrderedAmounts(text), [69.26, 99, 14.6]);
});

// רגרסיה על תקלה אמיתית: מתוך 11 עסקאות בצילום מסך של ארנק נקלטה אחת,
// בסכום שגוי (₪6 במקום ₪69.26). הסיבה: המודל העברי הורס זיהוי ספרות.
// הפתרון: מעבר OCR נפרד לספרות, ומיזוג לפי סדר.
test('מיזוג שני מעברי OCR על צילום ארנק אמיתי', () => {
  const namesText = readFileSync(join(FIXTURES, 'wallet-ocr-names.txt'), 'utf8');
  const amountsText = readFileSync(join(FIXTURES, 'wallet-ocr-amounts.txt'), 'utf8');

  // לפני התיקון: מעבר יחיד מזהה עסקה אחת בלבד, בסכום שגוי
  const singlePass = parseTransactions(namesText, TODAY);
  assert.ok(singlePass.length <= 1, 'מעבר יחיד אכן נכשל על הקלט הזה');

  const rows = mergeTwoPass(namesText, amountsText, TODAY);
  assert.equal(rows.length, 10, 'כל העסקאות נקלטות');
  assert.deepEqual(
    rows.map((r) => r.amount),
    [69.26, 99, 45, 56, 18, 10, 14.6, 14.8, 28, 19.9]
  );
  assert.deepEqual(
    rows.map((r) => r.merchant),
    [
      'am:pm',
      'קי.אס.פי',
      'Baloona',
      'Hen Ba Gina',
      'Rani Aim Nihol Gany Tikva',
      'Belo',
      'Quicky',
      'Bella Market',
      'Tamboria',
      'Quicky',
    ]
  );
  // תאריכים יחסיים ומפורשים
  assert.equal(rows[0].date, '2026-08-02', 'אתמול');
  assert.equal(rows[2].date, '2026-08-01', 'יום שבת');
  assert.equal(rows[7].date, '2026-07-24', '24.7.2026');
});

// רגרסיה: באותם שני צילומי מסך של אותן עסקאות, פעם נקלטו 4/4 ופעם 3/4.
// הסיבה: ה-OCR השמיט את סימן ה-₪ בשורה אחת, ולכן היא לא זוהתה כעסקה -
// והשיוך לפי סדר הזיז את כל הסכומים (Shuk Hayir קיבל את הסכום של Supersal).
// הפתרון: שיוך לפי מיקום אנכי במקום לפי סדר.
test('mergeByPosition עמיד לשורה שבה ה-OCR השמיט את סימן המטבע', () => {
  const { nameLines, amountLines } = JSON.parse(
    readFileSync(join(FIXTURES, 'wallet-dark-lines.json'), 'utf8')
  );
  // מוודאים שהקלט אכן מכיל את השורה הבעייתית - בלי ₪
  const problem = nameLines.find((l) => l.text.includes('Supersal'));
  assert.ok(problem && !problem.text.includes('₪'), 'שורת Supersal אכן חסרת סימן מטבע');

  const rows = mergeByPosition(nameLines, amountLines, TODAY);
  assert.equal(rows.length, 4, 'כל ארבע העסקאות נקלטות');
  assert.deepEqual(
    rows.map((r) => r.amount),
    [114.93, 29.4, 5.9, 251.47]
  );
  assert.deepEqual(
    rows.map((r) => r.merchant),
    ['AliExpress', 'Supersal Dil', 'Shuk Hayir', 'פז מנחם - Yellow']
  );
  assert.equal(rows[2].merchant, 'Shuk Hayir');
  assert.equal(rows[2].amount, 5.9, 'הסכום הנכון, לא זה של השורה שמעל');
  assert.deepEqual(
    rows.map((r) => r.date),
    ['2026-07-20', '2026-06-19', '2026-05-24', '2026-05-12']
  );
});

test('זיהוי מטבע זר', () => {
  assert.equal(detectCurrency('€ 45.00'), 'EUR');
  assert.equal(detectCurrency('$12.50'), 'USD');
  assert.equal(detectCurrency('£9.99'), 'GBP');
  assert.equal(detectCurrency('₪ 45.00'), 'ILS');
  assert.equal(detectCurrency('45.00'), 'ILS', 'ברירת מחדל: שקל');
  // סכומים במטבע זר נקלטים ולא מפוספסים
  assert.equal(extractAmount('€ 45.00'), 45);
  assert.equal(extractAmount('$ 1,200.50'), 1200.5);
});

test('mergeByPosition מסמן עסקה במטבע זר', () => {
  const nameLines = [
    { text: '€ 45.00        Amazon DE', y: 100 },
    { text: '20.7.2026', y: 130 },
    { text: '₪ 30.00        שופרסל', y: 300 },
  ];
  const amountLines = [
    { text: '€ 45.00', y: 100 },
    { text: '30.00', y: 300 },
  ];
  const rows = mergeByPosition(nameLines, amountLines, TODAY);
  assert.equal(rows.length, 2);
  assert.equal(rows[0].currency, 'EUR');
  assert.equal(rows[0].amount, 45);
  assert.equal(rows[1].currency, 'ILS');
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

test('canonicalCategory מזהה תעתיק לטיני של בתי עסק ישראליים', () => {
  // הארנק מציג שמות ישראליים באנגלית, ולכן נדרש תעתיק ולא רק עברית
  assert.equal(canonicalCategory('Supersal Dil'), 'מזון וסופר');
  assert.equal(canonicalCategory('Shuk Hayir'), 'מזון וסופר');
  assert.equal(canonicalCategory('Rami Levy'), 'מזון וסופר');
  assert.equal(canonicalCategory('Bella Market'), 'מזון וסופר');
  assert.equal(canonicalCategory('פז מנחם - Yellow'), 'תחבורה ודלק');
  assert.equal(canonicalCategory('Aroma TLV'), 'בילויים');
  assert.equal(canonicalCategory('Super-Pharm'), 'בריאות');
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
