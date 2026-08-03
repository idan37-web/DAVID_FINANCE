// זיהוי קטגוריה לפי שם בית העסק, ואייקון לכל קטגוריה.
// המיפוי מחזיר "קטגוריה קנונית", ואז מתאימים אותה לקטגוריות שקיימות בפועל
// אצל המשתמש - כך שגם קטגוריות שהוא הוסיף בעצמו נתפסות.

// מילות מפתח לכל קטגוריה קנונית. ההתאמה היא substring, ללא תלות ברישיות.
const MERCHANT_KEYWORDS = {
  'מזון וסופר': [
    'שופרסל', 'רמי לוי', 'ויקטורי', 'יוחננוף', 'טיב טעם', 'מגה', 'אושר עד', 'יינות ביתן',
    'סופר', 'מכולת', 'פרש מרקט', 'סטופ מרקט', 'am:pm', 'ampm', 'טיב', 'חצי חינם',
    'קימת', 'מחסני השוק', 'קופיקס', 'shufersal', 'victory', 'tiv taam', 'market',
    'מאפה', 'מאפיית', 'קצביית', 'קצבייה', 'ירקות', 'פירות', 'דליקטס', 'קונדיטוריה',
    // תעתיק לטיני - כך מופיעים בתי עסק ישראליים בארנק Apple Pay
    'supersal', 'shufersal', 'rami levy', 'ramy levy', 'yohananof', 'yochananof',
    'tiv taam', 'osher ad', 'yeinot bitan', 'hatzi hinam', 'mega', 'shuk', 'makolet',
    'super ', 'minimarket', 'mini market', 'grocery', 'bakery', 'konditoria',
  ],
  'תחבורה ודלק': [
    'פז', 'דלק', 'סונול', 'דור אלון', 'טן ', 'yellow', 'מנטה', 'alonit', 'אלונית',
    'רב קו', 'רב-קו', 'הרכבת', 'רכבת ישראל', 'אגד', 'דן ', 'מטרופולין', 'קווים',
    'מונית', 'גט טקסי', 'gett', 'uber', 'אובר', 'yango', 'יאנגו', 'bubble',
    'חניון', 'פנגו', 'pango', 'סלופארק', 'cellopark', 'אוטותל', 'car2go', 'ווי דרייב',
    'paz', 'sonol', 'delek', 'parking', 'טסט', 'מוסך', 'צמיג',
    'paz ', 'yellow', 'dor alon', 'ten ', 'rav kav', 'egged', 'israel railways',
    'monit', 'taxi', 'hanyon', 'garage', 'tire',
  ],
  'בילויים': [
    'קפה', 'cafe', 'coffee', 'ארומה', 'לנדוור', 'קפה קפה', 'גרג', 'רולדין', 'ביגה',
    'מסעדה', 'מסעדת', 'ביסטרו', 'בר ', 'פאב', 'בורגר', 'burger', 'פיצה', 'pizza',
    'סושי', 'sushi', 'המבורגר', 'שווארמה', 'פלאפל', 'חומוס', 'סנדוויץ', 'נודלס',
    'מקדונלד', 'mcdonald', 'בורגראנץ', 'קפוצינו', 'על האש', 'גלידה', 'גלידריה',
    'סינמה', 'יס פלאנט', 'רב חן', 'קולנוע', 'תיאטרון', 'הופעה', 'כרטיסים',
    'wolt', 'וולט', '10bis', 'תן ביס', 'מישלוח', 'משלוח',
    'aroma', 'landwer', 'cofix', 'greg', 'roladin', 'restaurant', 'bistro',
    'falafel', 'hummus', 'shawarma', 'shipudei', 'kafe', 'espresso', 'bar ',
  ],
  'קניות': [
    'זארה', 'zara', 'קסטרו', 'castro', 'פוקס', 'fox', 'גולף', 'golf', 'רנואר',
    'h&m', 'pull&bear', 'bershka', 'מנגו', 'mango', 'טרמינל איקס', 'terminal x',
    'אלי אקספרס', 'aliexpress', 'אמזון', 'amazon', 'ebay', 'shein', 'asos', 'temu',
    'איקאה', 'ikea', 'הום סנטר', 'ace', 'אייס', 'ורדינון', 'כלי בית', 'מקס סטוק',
    'אופיס דיפו', 'סטימצקי', 'צומת ספרים', 'עלית', 'toys', 'טויס', 'מחסני חשמל',
    'אלקטרו', 'ksp', 'באג', 'bug', 'apple store', 'itunes', 'google play',
    'חנות', 'סטור', 'store', 'shop', 'קניון',
  ],
  'בריאות': [
    'סופר פארם', 'super-pharm', 'superpharm', 'ניו פארם', 'be פארם', 'בי פארם',
    'פארם', 'pharm', 'בית מרקחת', 'מרקחת', 'כללית', 'מכבי', 'מאוחדת', 'לאומית',
    'clalit', 'maccabi', 'meuhedet', 'leumit', 'dentist', 'optic', 'clinic',
    'קופת חולים', 'מרפאה', 'רופא', 'ד"ר', 'שיניים', 'אופטיק', 'אופטיקה', 'משקפיים',
    'מעבדה', 'בדיקות', 'פיזיותרפיה', 'תרופות',
  ],
};

// שמות נרדפים לקטגוריות של המשתמש, כדי להתאים קטגוריה קנונית לקטגוריה קיימת.
const CATEGORY_ALIASES = {
  'מזון וסופר': ['מזון', 'סופר', 'אוכל', 'מכולת', 'קניות בסופר', 'מצרכים'],
  'תחבורה ודלק': ['תחבורה', 'דלק', 'רכב', 'נסיעות', 'תחבורה ציבורית'],
  'בילויים': ['בילוי', 'בידור', 'מסעדות', 'פנאי', 'יציאות'],
  'קניות': ['קניה', 'שופינג', 'ביגוד', 'הלבשה'],
  'בריאות': ['בריאות', 'פארם', 'רפואה', 'תרופות', 'טואלטיקה'],
};

// אייקון לפי שם הקטגוריה (עובד גם על קטגוריות שהמשתמש הוסיף).
const ICON_KEYWORDS = [
  [['מזון', 'סופר', 'אוכל', 'מכולת', 'מצרכים'], '🛒'],
  [['תחבורה', 'דלק', 'רכב', 'נסיעות', 'מונית'], '⛽'],
  [['בילוי', 'בידור', 'מסעד', 'פנאי', 'קפה'], '🍽️'],
  [['קני', 'שופינג', 'ביגוד', 'הלבשה', 'בגד'], '🛍️'],
  [['בריאות', 'רפוא', 'תרופ', 'פארם', 'טואלטיקה', 'קוסמטיקה'], '💊'],
  [['בית', 'דיור', 'שכר דירה', 'ריהוט'], '🏠'],
  [['חשמל', 'מים', 'גז', 'ארנונה', 'חשבונות', 'תשתיות'], '💡'],
  [['ילד', 'חינוך', 'גן', 'בית ספר', 'צעצוע'], '🧸'],
  [['חיסכון', 'השקע', 'חסכון'], '🏦'],
  [['מתנ', 'אירוע', 'חתונ', 'יום הולדת'], '🎁'],
  [['ספורט', 'כושר', 'חדר כושר'], '🏋️'],
  [['חופש', 'טיול', 'נסיעה לחו', 'תיירות'], '✈️'],
  [['חיות', 'כלב', 'חתול', 'וטרינר'], '🐾'],
  [['תקשורת', 'סלולר', 'אינטרנט', 'טלפון'], '📱'],
  [['מנוי', 'מנויים', 'נטפליקס', 'ספוטיפיי'], '🔄'],
];

const norm = (s) => String(s ?? '').toLowerCase().trim();

// מחזיר אייקון מתאים לשם קטגוריה, עם ברירת מחדל ניטרלית.
export function categoryIcon(name) {
  const n = norm(name);
  for (const [keys, icon] of ICON_KEYWORDS) {
    if (keys.some((k) => n.includes(k))) return icon;
  }
  return '🏷️';
}

// מזהה את הקטגוריה הקנונית לפי שם בית העסק. מחזיר null אם לא זוהתה.
// כשכמה מילות מפתח מתאימות, בוחרים את הארוכה ביותר (הספציפית ביותר).
export function canonicalCategory(merchant) {
  const m = norm(merchant);
  if (!m) return null;
  let bestLen = 0;
  let bestCategory = null;
  for (const [category, keywords] of Object.entries(MERCHANT_KEYWORDS)) {
    for (const kw of keywords) {
      const k = norm(kw);
      if (k && m.includes(k) && k.length > bestLen) {
        bestLen = k.length;
        bestCategory = category;
      }
    }
  }
  return bestCategory;
}

// בוחר מתוך הקטגוריות הקיימות אצל המשתמש את זו שמתאימה לשם בית העסק.
// מחזיר את אובייקט הקטגוריה, או את "אחר" / הראשונה אם לא זוהה.
export function guessCategory(merchant, categories) {
  const list = categories ?? [];
  const fallback =
    list.find((c) => norm(c.name) === 'אחר') ?? list[list.length - 1] ?? null;

  const canonical = canonicalCategory(merchant);
  if (!canonical) return { category: fallback, matched: false };

  // 1. התאמה מדויקת לשם הקטגוריה הקנונית
  let hit = list.find((c) => norm(c.name) === norm(canonical));
  // 2. התאמה חלקית (הקטגוריה של המשתמש מכילה את השם הקנוני או להפך)
  if (!hit) {
    hit = list.find(
      (c) => norm(c.name).includes(norm(canonical)) || norm(canonical).includes(norm(c.name))
    );
  }
  // 3. התאמה לפי שמות נרדפים
  if (!hit) {
    const aliases = (CATEGORY_ALIASES[canonical] ?? []).map(norm);
    hit = list.find((c) => aliases.some((a) => norm(c.name).includes(a) || a.includes(norm(c.name))));
  }

  return hit ? { category: hit, matched: true } : { category: fallback, matched: false };
}
