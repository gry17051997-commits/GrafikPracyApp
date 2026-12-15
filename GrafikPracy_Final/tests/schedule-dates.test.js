import test from 'node:test';
import assert from 'node:assert/strict';
import {monday, addDays, iso, shortDate, fullDate} from '../scheduleDates.js';

test('monday returns the same Monday at local midnight', () => {
  const result = monday(new Date(2026, 11, 14, 17, 45, 12));
  assert.equal(iso(result), '2026-12-14');
  assert.equal(result.getHours(), 0);
  assert.equal(result.getMinutes(), 0);
});

test('monday moves Sunday to the preceding Monday', () => {
  assert.equal(iso(monday(new Date(2026, 11, 13, 23, 59))), '2026-12-07');
});

test('addDays crosses month and year boundaries without mutating input', () => {
  const original = new Date(2026, 11, 31, 12, 0);
  const next = addDays(original, 1);
  assert.equal(iso(next), '2027-01-01');
  assert.equal(iso(original), '2026-12-31');
});

test('date formatters preserve the existing local YYYY-MM-DD and Polish labels', () => {
  const date = new Date(2027, 0, 5);
  assert.equal(iso(date), '2027-01-05');
  assert.equal(shortDate(date), '05.01');
  assert.equal(fullDate(date), '05.01.2027');
});
