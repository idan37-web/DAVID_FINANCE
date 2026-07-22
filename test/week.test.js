import { test } from 'node:test';
import assert from 'node:assert/strict';
import { weekStart, weekEnd, addDays, isValidDateStr } from '../src/week.js';

test('weekStart מחזיר את יום ראשון של אותו שבוע', () => {
  // 2026-07-22 הוא יום רביעי; יום ראשון שקדם לו הוא 2026-07-19.
  assert.equal(weekStart(new Date('2026-07-22T10:00:00Z'), 'UTC'), '2026-07-19');
});

test('יום ראשון עצמו הוא תחילת השבוע', () => {
  assert.equal(weekStart(new Date('2026-07-19T00:00:00Z'), 'UTC'), '2026-07-19');
});

test('שבת היא היום האחרון בשבוע', () => {
  assert.equal(weekStart(new Date('2026-07-25T23:00:00Z'), 'UTC'), '2026-07-19');
});

test('weekEnd מחזיר את השבת (6 ימים אחרי)', () => {
  assert.equal(weekEnd('2026-07-19'), '2026-07-25');
});

test('addDays חוצה גבול חודש', () => {
  assert.equal(addDays('2026-07-31', 1), '2026-08-01');
});

test('isValidDateStr מזהה תאריכים תקינים ולא תקינים', () => {
  assert.ok(isValidDateStr('2026-07-19'));
  assert.ok(!isValidDateStr('2026-13-40'));
  assert.ok(!isValidDateStr('לא-תאריך'));
  assert.ok(!isValidDateStr(''));
});
