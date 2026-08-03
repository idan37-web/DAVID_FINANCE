// ניתוח טקסט שהתקבל מסריקת צילום מסך של עסקאות (Apple Pay / ארנק / אפליקציית בנק).
// המטרה: לחלץ שם בית עסק, סכום, ותאריך - כשורות מובנות שאפשר לאשר ולהוסיף.

// שורות שאינן בית עסק ואין להתייחס אליהן כשם.
const NOISE_PATTERNS = [
  /apple\s*pay/i,
  /google\s*pay/i,
  /^אפל\s*פיי/,
  /^ארנק$/,
  /^עסקאות/,
  /^העסקאות/,
  /^פעילות/,
  /^אחרונות/,
  /^היסטורי/,
  /^סה["׳']?כ/,
  /^יתרה/,
  /^כרטיס/,
  /^אשראי/,
  /^ויזה|^visa/i,
  /^מאסטרקארד|^mastercard/i,
  /^ישראכרט|^isracard/i,
  /^אמריקן|^amex/i,
  /^max\b|^מקס$/i,
  /^cal\b|^כאל$/i,
  /^\d{4}$/, // 4 ספרות אחרונות של כרטיס
  /^•+\s*\d{4}/,
  /^\*+\s*\d{4}/,
  /^בוצע/,
  /^אושר/,
  /^ממתין/,
  /^חיוב/,
  /^סטטוס/,
  /^\d{1,2}:\d{2}$/, // שעה בלבד
];

const HEBREW_MONTHS = {
  ינואר: 1, בינואר: 1,
  פברואר: 2, בפברואר: 2,
  מרץ: 3, במרץ: 3, מרס: 3, במרס: 3,
  אפריל: 4, באפריל: 4,
  מאי: 5, במאי: 5,
  יוני: 6, ביוני: 6,
  יולי: 7, ביולי: 7,
  אוגוסט: 8, באוגוסט: 8,
  ספטמבר: 9, בספטמבר: 9,
  אוקטובר: 10, באוקטובר: 10,
  נובמבר: 11, בנובמבר: 11,
  דצמבר: 12, בדצמבר: 12,
};

const isNoise = (line) => NOISE_PATTERNS.some((re) => re.test(line.trim()));

// מנקה סימני כיווניות (RTL/LTR marks) שמופיעים הרבה בפלט OCR של עברית.
const stripBidi = (s) => String(s ?? '').replace(/[‎‏‪-‮⁦-⁩]/g, '');

// ממיר מחרוזת ספרות שה-OCR פיצל ("6 9.26") למספר תקין.
function digitsToNumber(raw) {
  const compact = String(raw).replace(/\s+/g, '').replace(/,/g, '');
  // מאמתים שזה באמת מספר יחיד ולא שרשור של שני סכומים
  if (!/^\d{1,7}([.]\d{1,2})?$/.test(compact)) return null;
  const num = Number(compact);
  return Number.isFinite(num) && num > 0 ? num : null;
}

// מוצא סכום בשורה. תומך ב-₪12.34 / 12.34 ₪ / -₪12 / 1,234.56,
// וגם במקרים שבהם ה-OCR פיצל את הספרות ("₪ 6 9.26").
export function extractAmount(line) {
  const cleaned = stripBidi(line);

  // סכום אחרי סימן המטבע: לוקחים את כל רצף הספרות/רווחים/נקודות שאחריו
  let m = cleaned.match(/(?:₪|€|\$|£|ils|nis|eur|usd|gbp)\s*([\d][\d\s,.]*)/i);
  if (m) {
    const n = digitsToNumber(m[1].replace(/[.,]\s*$/, ''));
    if (n != null) return n;
  }

  // סכום לפני סימן המטבע
  m = cleaned.match(/([\d][\d\s,.]*?)\s*(?:₪|€|\$|£|ils|nis|eur|usd|gbp|ש["׳']?ח)/i);
  if (m) {
    const n = digitsToNumber(m[1]);
    if (n != null) return n;
  }

  return null;
}

// סכום מתוך שורה של מעבר ה-OCR הספרתי. שם אין הקשר, ולכן הכלל מחמיר:
// שתי ספרות עשרוניות (כמקובל בתצוגת עסקאות), או מספר שלם לצד סימן מטבע.
export function extractAmountFromDigitLine(line) {
  const s = stripBidi(line);
  const dec = s.match(/(?<![\d.,])(\d{1,6})[.,](\d{2})(?![.,]?\d)/);
  if (dec) return Number(`${dec[1]}.${dec[2]}`);
  if (CURRENCY_RE.test(s)) {
    const whole = s.match(/(?<![\d.,])(\d{1,6})(?![\d.,])/);
    if (whole) {
      const n = Number(whole[1]);
      if (n > 0) return n;
    }
  }
  return null;
}

// מוצא תאריך בשורה ומחזיר YYYY-MM-DD, או null.
// today מאפשר לפרש "היום"/"אתמול" ותאריכים בלי שנה.
export function extractDate(line, today = new Date()) {
  const s = String(line ?? '').trim();
  if (!s) return null;
  const iso = (y, m, d) =>
    `${y}-${String(m).padStart(2, '0')}-${String(d).padStart(2, '0')}`;

  if (/היום|today/i.test(s)) {
    return iso(today.getFullYear(), today.getMonth() + 1, today.getDate());
  }
  if (/אתמול|yesterday/i.test(s)) {
    const y = new Date(today);
    y.setDate(y.getDate() - 1);
    return iso(y.getFullYear(), y.getMonth() + 1, y.getDate());
  }

  // "יום שבת" / "יום שישי" - הארנק מציג ימי שבוע לעסקאות אחרונות.
  // מפרשים כיום האחרון שחלף עם השם הזה.
  const WEEKDAYS = { ראשון: 0, שני: 1, שלישי: 2, רביעי: 3, חמישי: 4, שישי: 5, שבת: 6 };
  // ה-OCR לעיתים משמיט את הרווח ("יוםשבת")
  const wd = s.match(/יום\s*(ראשון|שני|שלישי|רביעי|חמישי|שישי|שבת)/);
  if (wd) {
    const target = WEEKDAYS[wd[1]];
    const d = new Date(today);
    // אחורה עד ליום המבוקש (עד 7 ימים); אם היום הוא אותו יום - שבוע אחורה
    let back = (d.getDay() - target + 7) % 7;
    if (back === 0) back = 7;
    d.setDate(d.getDate() - back);
    return iso(d.getFullYear(), d.getMonth() + 1, d.getDate());
  }

  // 01/08/2026 | 1.8.26 | 01-08-2026
  let m = s.match(/(\d{1,2})[./-](\d{1,2})[./-](\d{2,4})/);
  if (m) {
    let [, d, mo, y] = m.map(Number);
    if (y < 100) y += 2000;
    if (mo >= 1 && mo <= 12 && d >= 1 && d <= 31) return iso(y, mo, d);
  }

  // 1 באוגוסט 2026 / 1 באוגוסט
  m = s.match(/(\d{1,2})\s+(ב?[א-ת]+)\.?\s*(\d{4})?/);
  if (m) {
    const d = Number(m[1]);
    const mo = HEBREW_MONTHS[m[2]];
    if (mo && d >= 1 && d <= 31) return iso(Number(m[3]) || today.getFullYear(), mo, d);
  }

  // 01.08 (בלי שנה) - מניחים את השנה הנוכחית
  m = s.match(/^(\d{1,2})[./](\d{1,2})$/);
  if (m) {
    const [, d, mo] = m.map(Number);
    if (mo >= 1 && mo <= 12 && d >= 1 && d <= 31) return iso(today.getFullYear(), mo, d);
  }

  return null;
}

// האם השורה נראית כמו שם בית עסק (יש בה אותיות, והיא לא רעש/תאריך/סכום בלבד).
function looksLikeMerchant(line) {
  const s = line.trim();
  if (!s || s.length < 2 || isNoise(s)) return false;
  if (!/[א-תa-z]/i.test(s)) return false; // חייב להכיל אותיות
  // שורה שהיא רק תאריך
  const withoutDate = s.replace(/\d{1,2}[./-]\d{1,2}([./-]\d{2,4})?/g, '').trim();
  if (!/[א-תa-z]/i.test(withoutDate)) return false;
  // שורה שהיא רק תאריך מילולי ("1 באוגוסט")
  if (/^\d{1,2}\s+ב?[א-ת]+\.?\s*\d{0,4}$/.test(s) && HEBREW_MONTHS[s.split(/\s+/)[1]]) return false;
  return true;
}

// מנקה שם בית עסק משאריות (סכום, תאריך, חיצי ניווט, סימני כיווניות).
function cleanMerchant(line) {
  return stripBidi(line)
    .replace(/[-−]?\s*(?:₪|ils|nis)\s*[\d\s,.]*/gi, ' ')
    .replace(/[\d,]+(?:[.,]\d{1,2})?\s*(?:₪|ils|nis|ש["׳']?ח)/gi, ' ')
    .replace(/\d{1,2}[./-]\d{1,2}([./-]\d{2,4})?/g, ' ')
    .replace(/\d{1,2}:\d{2}/g, ' ')
    // חיצי ניווט ותווי עזר שה-OCR קולט מהממשק
    .replace(/[<>‹›«»|]/g, ' ')
    // ספרות בודדות שנותרו בקצוות (שאריות של סכום שלא נוקה)
    .replace(/^\s*[\d.,]+\s+|\s+[\d.,]+\s*$/g, ' ')
    .replace(/\s{2,}/g, ' ')
    .trim()
    .slice(0, 60);
}

const CURRENCY_RE = /₪|€|\$|£|ils|nis|eur|usd|gbp|ש["׳']?ח/i;

// זיהוי המטבע לפי הסימן שבשורה. ברירת המחדל: שקל.
export function detectCurrency(line) {
  const s = stripBidi(line);
  if (/€|\beur\b/i.test(s)) return 'EUR';
  if (/\$|\busd\b/i.test(s)) return 'USD';
  if (/£|\bgbp\b/i.test(s)) return 'GBP';
  return 'ILS';
}

// מנתח טקסט OCR שלם ומחזיר רשימת עסקאות מועמדות.
// כל עסקה: { merchant, amount, date }
// opts.anchorOnCurrency - לזהות שורת עסקה לפי סימן המטבע גם כשהסכום
// עצמו לא נקרא נכון (משמש במעבר ה-OCR שמיועד לשמות בלבד).
export function parseTransactions(text, today = new Date(), opts = {}) {
  const lines = String(text ?? '')
    .split(/\r?\n/)
    .map((l) => l.trim())
    .filter(Boolean);

  const results = [];
  const usedAsMerchant = new Set();

  lines.forEach((line, i) => {
    const amount = extractAmount(line);
    if (amount == null && !(opts.anchorOnCurrency && CURRENCY_RE.test(stripBidi(line)))) return;

    // שם בית העסק: קודם באותה שורה, אחרת בשורות הסמוכות (למעלה ואז למטה).
    let merchant = '';
    const sameLine = cleanMerchant(line);
    if (looksLikeMerchant(sameLine)) {
      merchant = sameLine;
    } else {
      for (const j of [i - 1, i - 2, i + 1, i + 2]) {
        if (j < 0 || j >= lines.length || usedAsMerchant.has(j)) continue;
        if (extractAmount(lines[j]) != null) continue; // שורת סכום אחרת
        const cand = cleanMerchant(lines[j]);
        if (looksLikeMerchant(cand)) {
          merchant = cand;
          usedAsMerchant.add(j);
          break;
        }
      }
    }

    // תאריך: בשורה עצמה, ואחרת בשורות שאחריה - בפריסה של ארנק התאריך
    // מופיע מתחת לשם בית העסק. חיפוש אחורה רק כמוצא אחרון, כדי לא
    // לתפוס בטעות את התאריך של העסקה הקודמת.
    let date = extractDate(line, today);
    if (!date) {
      for (const j of [i + 1, i + 2, i + 3, i - 1]) {
        if (j < 0 || j >= lines.length) continue;
        // לא חוצים אל תוך שורת עסקה אחרת
        if (j > i && CURRENCY_RE.test(stripBidi(lines[j]))) break;
        date = extractDate(lines[j], today);
        if (date) break;
      }
    }

    results.push({ merchant: merchant || '', amount, date: date || null });
  });

  return results;
}

// מחלץ סכומי מטבע לפי הסדר שבו הם מופיעים.
// משמש למעבר ה-OCR ה"ספרתי" (אנגלית + רשימת תווים), שם הטקסט מסביב הוא רעש.
// הכלל: מספר עם בדיוק שתי ספרות עשרוניות, שאינו חלק מתאריך (25.7.2026)
// ואינו חלק ממספר ארוך יותר.
export function extractOrderedAmounts(text) {
  const cleaned = stripBidi(text);
  const re = /(?<![\d.,])(\d{1,6})[.,](\d{2})(?![.,]?\d)/g;
  const out = [];
  for (const m of cleaned.matchAll(re)) {
    const num = Number(`${m[1]}.${m[2]}`);
    if (Number.isFinite(num) && num > 0) out.push(num);
  }
  return out;
}

// ממזג שני מעברי OCR על אותה תמונה:
//   namesText   - עברית+אנגלית: נותן שמות בתי עסק ותאריכים אמינים
//   amountsText - אנגלית בלבד עם רשימת תווים ספרתית: נותן סכומים אמינים
// המודל העברי פוגע קשות בזיהוי ספרות, ולכן הסכומים נלקחים רק מהמעבר הספרתי.
// השיוך נעשה לפי סדר, כי רשימת עסקאות היא רשימה אנכית אחידה.
// מיזוג לפי מיקום אנכי - הדרך האמינה.
//   nameLines   - [{ text, y }] ממעבר heb+eng
//   amountLines - [{ text, y }] ממעבר eng+ספרות
// כל סכום משויך לשורת השם שנמצאת באותו גובה, ולא לפי סדר. כך השמטה של
// סימן ₪ באחת השורות (קורה ל-OCR) לא גורמת להזזת כל הסכומים.
export function mergeByPosition(nameLines, amountLines, today = new Date()) {
  const amounts = (amountLines ?? [])
    .map((l) => ({ amount: extractAmountFromDigitLine(l.text), y: l.y, text: l.text }))
    .filter((a) => a.amount != null && a.amount > 0)
    .sort((a, b) => a.y - b.y);
  if (!amounts.length) return [];

  const names = (nameLines ?? []).map((l) => ({ text: String(l.text ?? ''), y: l.y })).sort((a, b) => a.y - b.y);

  // סובלנות אנכית: חצי מהמרווח האופייני בין עסקאות (ולפחות 12 פיקסלים)
  const gaps = amounts.slice(1).map((a, i) => a.y - amounts[i].y);
  const typicalGap = gaps.length ? gaps.sort((x, y) => x - y)[Math.floor(gaps.length / 2)] : 60;
  const tolerance = Math.max(12, Math.round(typicalGap * 0.45));

  return amounts.map((a, idx) => {
    const nextY = amounts[idx + 1]?.y ?? Infinity;

    // שם בית העסק: שורת השמות הקרובה ביותר בגובה
    let merchant = '';
    let bestDist = Infinity;
    for (const n of names) {
      const dist = Math.abs(n.y - a.y);
      if (dist > tolerance || dist >= bestDist) continue;
      const cand = cleanMerchant(n.text);
      if (!looksLikeMerchant(cand)) continue;
      merchant = cand;
      bestDist = dist;
    }

    // תאריך: בשורות שמתחת לעסקה, עד לעסקה הבאה
    let date = null;
    for (const n of names) {
      if (n.y < a.y - tolerance || n.y >= nextY) continue;
      const d = extractDate(n.text, today);
      if (d) {
        date = d;
        break;
      }
    }

    // מטבע: נלקח משורת הסכום, ואם אין - משורת השם באותו גובה
    const nearName = names.find((n) => Math.abs(n.y - a.y) <= tolerance);
    const currency =
      detectCurrency(a.text) !== 'ILS' ? detectCurrency(a.text) : detectCurrency(nearName?.text ?? '');

    return { merchant, amount: a.amount, date, currency };
  });
}

export function mergeTwoPass(namesText, amountsText, today = new Date()) {
  const base = parseTransactions(namesText, today, { anchorOnCurrency: true });
  const amounts = extractOrderedAmounts(amountsText);
  if (!amounts.length) return base;

  // אם מספר הפריטים תואם - שיוך אחד לאחד. אחרת נשענים על הסדר עד
  // לקצר שביניהם, ומסמנים את מה שלא הצלחנו לאמת.
  return base.map((row, i) => {
    const amount = amounts[i];
    return amount == null
      ? { ...row, amountUncertain: true }
      : { ...row, amount, amountUncertain: false };
  });
}
