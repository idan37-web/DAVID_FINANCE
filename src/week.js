// חישובי שבוע: השבוע מתחיל תמיד ביום ראשון, לפי אזור הזמן של משק הבית.
export const TIME_ZONE = process.env.TZ_HOUSEHOLD || 'Asia/Jerusalem';

// מחזיר את תאריך יום ראשון (YYYY-MM-DD) של השבוע שבו נמצא התאריך הנתון.
export function weekStart(date = new Date(), timeZone = TIME_ZONE) {
  const parts = Object.fromEntries(
    new Intl.DateTimeFormat('en-CA', {
      timeZone,
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
    })
      .formatToParts(date)
      .map((p) => [p.type, p.value])
  );
  const local = new Date(Date.UTC(+parts.year, +parts.month - 1, +parts.day));
  local.setUTCDate(local.getUTCDate() - local.getUTCDay()); // getUTCDay: ראשון = 0
  return local.toISOString().slice(0, 10);
}

// מוסיף ימים לתאריך בפורמט YYYY-MM-DD ומחזיר באותו פורמט.
export function addDays(dateStr, days) {
  const d = new Date(`${dateStr}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() + days);
  return d.toISOString().slice(0, 10);
}

// סוף השבוע (שבת) עבור תאריך תחילת שבוע נתון.
export function weekEnd(weekStartStr) {
  return addDays(weekStartStr, 6);
}

export function isValidDateStr(s) {
  return typeof s === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(s) && !Number.isNaN(Date.parse(`${s}T00:00:00Z`));
}
