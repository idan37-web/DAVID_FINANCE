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

// מוצא סכום בשורה. תומך ב-₪12.34 / 12.34 ₪ / -₪12 / 1,234.56
export function extractAmount(line) {
  const cleaned = String(line ?? '').replace(/[‎‏‪-‮]/g, '');
  const patterns = [
    /[-−]?\s*(?:₪|ils|nis)\s*([\d,]+(?:[.,]\d{1,2})?)/i,
    /([\d,]+(?:[.,]\d{1,2})?)\s*(?:₪|ils|nis|ש["׳']?ח)/i,
  ];
  for (const re of patterns) {
    const m = cleaned.match(re);
    if (m) {
      const num = Number(m[1].replace(/,/g, '').replace(',', '.'));
      if (Number.isFinite(num) && num > 0) return num;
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

// מנקה שם בית עסק משאריות (סכום, תאריך, סימני כיווניות).
function cleanMerchant(line) {
  return String(line)
    .replace(/[‎‏‪-‮]/g, '')
    .replace(/[-−]?\s*(?:₪|ils|nis)\s*[\d,]+(?:[.,]\d{1,2})?/gi, '')
    .replace(/[\d,]+(?:[.,]\d{1,2})?\s*(?:₪|ils|nis|ש["׳']?ח)/gi, '')
    .replace(/\d{1,2}[./-]\d{1,2}([./-]\d{2,4})?/g, '')
    .replace(/\d{1,2}:\d{2}/g, '')
    .replace(/\s{2,}/g, ' ')
    .trim()
    .slice(0, 60);
}

// מנתח טקסט OCR שלם ומחזיר רשימת עסקאות מועמדות.
// כל עסקה: { merchant, amount, date }
export function parseTransactions(text, today = new Date()) {
  const lines = String(text ?? '')
    .split(/\r?\n/)
    .map((l) => l.trim())
    .filter(Boolean);

  const results = [];
  const usedAsMerchant = new Set();

  lines.forEach((line, i) => {
    const amount = extractAmount(line);
    if (amount == null) return;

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

    // תאריך: מחפשים בשורה עצמה ובשורות הסמוכות.
    let date = extractDate(line, today);
    if (!date) {
      for (const j of [i + 1, i - 1, i + 2, i - 2]) {
        if (j < 0 || j >= lines.length) continue;
        date = extractDate(lines[j], today);
        if (date) break;
      }
    }

    results.push({ merchant: merchant || '', amount, date: date || null });
  });

  return results;
}
