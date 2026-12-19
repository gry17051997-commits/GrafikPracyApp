import test from 'node:test';
import assert from 'node:assert/strict';
import {monday, addDays, iso, shortDate, fullDate, timestampMillis, weekDateKey} from '../scheduleDates.js';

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

test('timestampMillis normalizes numbers, ISO strings and timestamp objects', () => {
  assert.equal(timestampMillis(123),123);
  assert.equal(timestampMillis('2026-12-16T10:00:00.000Z'),Date.parse('2026-12-16T10:00:00.000Z'));
  assert.equal(timestampMillis({toMillis:()=>456}),456);
  assert.equal(timestampMillis({seconds:7}),7000);
  assert.equal(timestampMillis(null),0);
  assert.equal(timestampMillis('invalid'),0);
});

test('weekDateKey calculates stable UTC date keys across month and year boundaries', () => {
  assert.equal(weekDateKey('2026-12-14', 0), '2026-12-14');
  assert.equal(weekDateKey('2026-12-14', 6), '2026-12-20');
  assert.equal(weekDateKey('2026-12-28', 6), '2027-01-03');
  assert.equal(weekDateKey('2027-01-04', -1), '2027-01-03');
});

test('weekDateKey rejects malformed week identifiers', () => {
  assert.throws(() => weekDateKey('2026-2-03', 0), /Invalid week key/);
  assert.throws(() => weekDateKey('', 0), /Invalid week key/);
});
