import test from 'node:test';
import assert from 'node:assert/strict';
import {
  PAGE_1_AND_3_TIMES,
  PAGE_2_AND_4_TIMES,
  getPostingTimeForListIndex,
  getPostingTimeForSlot,
} from './postingSchedule';

test('Page 1 (List A slots 1-10) matches schedule exactly', () => {
  const actual = Array.from({ length: 10 }, (_, i) => getPostingTimeForSlot(i + 1, 20));
  assert.deepEqual(actual, [
    '1:00',
    '4:00',
    '6:00',
    '8:00',
    '11:00',
    '14:00',
    '15:00',
    '18:00',
    '21:00',
    '22:00',
  ]);
});

test('Page 2 (List A slots 11-20) matches schedule exactly', () => {
  const actual = Array.from({ length: 10 }, (_, i) => getPostingTimeForSlot(i + 11, 20));
  assert.deepEqual(actual, [
    '2:00',
    '3:00',
    '7:00',
    '9:00',
    '10:00',
    '13:00',
    '16:00',
    '17:00',
    '20:00',
    '23:00',
  ]);
});

test('Page 3 (List B slots 21-30) and Page 4 (List B slots 31-40) mirror Pages 1 and 2', () => {
  const page3 = Array.from({ length: 10 }, (_, i) => getPostingTimeForSlot(i + 21, 20));
  const page4 = Array.from({ length: 10 }, (_, i) => getPostingTimeForSlot(i + 31, 20));
  assert.deepEqual(page3, [...PAGE_1_AND_3_TIMES]);
  assert.deepEqual(page4, [...PAGE_2_AND_4_TIMES]);
});

test('getPostingTimeForListIndex handles invalid/out-of-range indexes', () => {
  assert.equal(getPostingTimeForListIndex(-1), null);
  assert.equal(getPostingTimeForListIndex(20), null);
  assert.equal(getPostingTimeForSlot(0, 20), null);
  assert.equal(getPostingTimeForSlot(41, 20), null);
});
