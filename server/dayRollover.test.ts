import test from 'node:test';
import assert from 'node:assert/strict';
import {
  DEFAULT_DAY_RESET_HOUR,
  getMsUntilNextDayReset,
  getWorkflowDateString,
} from './dayRollover.ts';

test('defaults daily reset hour to 5 AM (05:00)', () => {
  assert.equal(DEFAULT_DAY_RESET_HOUR, 5);
});

test('keeps previous day active from 00:00 until 04:59:59 UTC/local and switches at 05:00', () => {
  const tz = 'UTC';
  assert.equal(getWorkflowDateString(new Date('2026-12-22T23:59:59.000Z'), tz), '2026-12-22');
  assert.equal(getWorkflowDateString(new Date('2026-12-23T00:00:00.000Z'), tz), '2026-12-22');
  assert.equal(getWorkflowDateString(new Date('2026-12-23T03:30:00.000Z'), tz), '2026-12-22');
  assert.equal(getWorkflowDateString(new Date('2026-12-23T04:59:59.000Z'), tz), '2026-12-22');
  assert.equal(getWorkflowDateString(new Date('2026-12-23T05:00:00.000Z'), tz), '2026-12-23');
});

test('handles year boundary rollover cleanly at 05:00', () => {
  const tz = 'UTC';
  assert.equal(getWorkflowDateString(new Date('2027-01-01T02:15:00.000Z'), tz), '2026-12-31');
  assert.equal(getWorkflowDateString(new Date('2027-01-01T05:00:00.000Z'), tz), '2027-01-01');
});

test('handles Africa/Casablanca (WET) and Europe/Paris (CET/UTC+1) late-night shift correctly', () => {
  // In Africa/Casablanca on 2026-12-23 (WET / UTC+0)
  assert.equal(getWorkflowDateString(new Date('2026-12-23T04:59:00.000Z'), 'Africa/Casablanca'), '2026-12-22');
  assert.equal(getWorkflowDateString(new Date('2026-12-23T05:00:00.000Z'), 'Africa/Casablanca'), '2026-12-23');
  // In Europe/Paris on 2026-12-23 (CET / UTC+1): 03:59Z is 04:59 CET -> still 2026-12-22; 04:00Z is 05:00 CET -> 2026-12-23
  assert.equal(getWorkflowDateString(new Date('2026-12-23T03:59:00.000Z'), 'Europe/Paris'), '2026-12-22');
  assert.equal(getWorkflowDateString(new Date('2026-12-23T04:00:00.000Z'), 'Europe/Paris'), '2026-12-23');
});

test('getMsUntilNextDayReset computes exact time remaining until 05:00', () => {
  const tz = 'UTC';
  // 01:00 UTC -> 4 hours until 05:00
  assert.equal(
    getMsUntilNextDayReset(new Date('2026-12-23T01:00:00.000Z'), tz),
    4 * 3600 * 1000
  );
  // 04:59 UTC -> 60 seconds until 05:00
  assert.equal(
    getMsUntilNextDayReset(new Date('2026-12-23T04:59:00.000Z'), tz),
    60 * 1000
  );
  // 23:00 UTC -> 6 hours until next day 05:00
  assert.equal(
    getMsUntilNextDayReset(new Date('2026-12-22T23:00:00.000Z'), tz),
    6 * 3600 * 1000
  );
  // 05:00 UTC -> full 24 hours until next 05:00
  assert.equal(
    getMsUntilNextDayReset(new Date('2026-12-23T05:00:00.000Z'), tz),
    24 * 3600 * 1000
  );
});
