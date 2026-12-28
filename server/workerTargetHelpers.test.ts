import test from 'node:test';
import assert from 'node:assert/strict';
import {
  DEFAULT_DAILY_URL_TARGET,
  normalizeDailyUrlTarget,
  validateDailyUrlTargetInput,
  planBatchShrinkForTarget,
  resetWorkerDailyBatchProgress,
} from './workerTargetHelpers.ts';

test('normalizeDailyUrlTarget falls back to 20 and clamps bounds', () => {
  assert.equal(normalizeDailyUrlTarget(undefined), DEFAULT_DAILY_URL_TARGET);
  assert.equal(normalizeDailyUrlTarget(null), 20);
  assert.equal(normalizeDailyUrlTarget(''), 20);
  assert.equal(normalizeDailyUrlTarget('abc'), 20);
  assert.equal(normalizeDailyUrlTarget(15), 15);
  assert.equal(normalizeDailyUrlTarget('25'), 25);
  assert.equal(normalizeDailyUrlTarget(0), 1);
  assert.equal(normalizeDailyUrlTarget(-5), 1);
  assert.equal(normalizeDailyUrlTarget(250), 100);
});

test('validateDailyUrlTargetInput accepts integers 1..100 and rejects invalid values', () => {
  assert.deepEqual(validateDailyUrlTargetInput(1), { ok: true, value: 1 });
  assert.deepEqual(validateDailyUrlTargetInput(20), { ok: true, value: 20 });
  assert.deepEqual(validateDailyUrlTargetInput('35'), { ok: true, value: 35 });
  assert.equal(validateDailyUrlTargetInput(0).ok, false);
  assert.equal(validateDailyUrlTargetInput(101).ok, false);
  assert.equal(validateDailyUrlTargetInput(12.5).ok, false);
  assert.equal(validateDailyUrlTargetInput('xyz').ok, false);
  assert.equal(validateDailyUrlTargetInput('').ok, false);
});

test('planBatchShrinkForTarget keeps all posts when already within target', () => {
  const posts = [{ id: 1, protected: false }, { id: 2, protected: true }];
  const plan = planBatchShrinkForTarget(posts, (p) => p.protected, 5);
  assert.equal(plan.kept.length, 2);
  assert.equal(plan.removed.length, 0);
  assert.equal(plan.protectedCount, 1);
});

test('planBatchShrinkForTarget removes only unprotected posts when lowering target', () => {
  const posts = [
    { id: 1, protected: true },
    { id: 2, protected: false },
    { id: 3, protected: true },
    { id: 4, protected: false },
    { id: 5, protected: false },
  ];
  const plan = planBatchShrinkForTarget(posts, (p) => p.protected, 3);
  assert.deepEqual(plan.kept.map((p) => p.id), [1, 2, 3]);
  assert.deepEqual(plan.removed.map((p) => p.id), [4, 5]);
  assert.equal(plan.protectedCount, 2);
});

test('planBatchShrinkForTarget never removes protected posts even when protectedCount > target', () => {
  const posts = [
    { id: 1, protected: true },
    { id: 2, protected: true },
    { id: 3, protected: true },
    { id: 4, protected: false },
  ];
  const plan = planBatchShrinkForTarget(posts, (p) => p.protected, 2);
  assert.deepEqual(plan.kept.map((p) => p.id), [1, 2, 3]);
  assert.deepEqual(plan.removed.map((p) => p.id), [4]);
  assert.equal(plan.protectedCount, 3);
});

test('resetWorkerDailyBatchProgress resets ONLY today and preserves past-day validations', () => {
  const worker = {
    validatedPostKeys: ['past_1', 'shared_key', 'today_1'],
    usedPostKeys: ['past_1', 'shared_key', 'today_1'],
    dailyBatches: {
      '2026-12-18': {
        completedAt: '2026-12-18T20:00:00.000Z',
        posts: [
          {
            postKey: 'past_1',
            validated: true,
            validatedAt: '2026-12-18T10:00:00.000Z',
            errorNote: null,
            addedLink: 'https://example.com/past',
            baseComment: 'Past base',
            comment: 'Past base https://example.com/past',
            commentMissing: false,
          },
          {
            postKey: 'shared_key',
            validated: true,
            validatedAt: '2026-12-18T11:00:00.000Z',
            errorNote: null,
            addedLink: 'https://example.com/shared',
            baseComment: 'Shared base',
            comment: 'Shared base https://example.com/shared',
            commentMissing: false,
          },
        ],
      },
      '2026-12-19': {
        completedAt: '2026-12-19T10:00:00.000Z',
        posts: [
          {
            postKey: 'today_1',
            validated: true,
            validatedAt: '2026-12-19T09:00:00.000Z',
            errorNote: 'Old err',
            addedLink: 'https://example.com/test',
            baseComment: 'Base comment',
            comment: 'Base comment https://example.com/test',
            commentMissing: false,
          },
          {
            postKey: 'shared_key',
            validated: true,
            validatedAt: '2026-12-19T09:05:00.000Z',
            errorNote: null,
            addedLink: 'https://example.com/shared-today',
            baseComment: 'Shared base',
            comment: 'Shared base https://example.com/shared-today',
            commentMissing: false,
          },
        ],
      },
    },
  };

  const result = resetWorkerDailyBatchProgress(worker, '2026-12-19');
  assert.deepEqual(result, {
    found: true,
    totalSteps: 2,
    clearedValidatedSteps: 2,
    clearedLinksCount: 2,
    unlockedPostKeysCount: 1,
  });

  // Today reset cleanly to 0/N with base comments restored
  assert.equal(worker.dailyBatches['2026-12-19'].completedAt, null);
  assert.equal(worker.dailyBatches['2026-12-19'].posts[0].validated, false);
  assert.equal(worker.dailyBatches['2026-12-19'].posts[0].validatedAt, null);
  assert.equal(worker.dailyBatches['2026-12-19'].posts[0].errorNote, null);
  assert.equal(worker.dailyBatches['2026-12-19'].posts[0].addedLink, null);
  assert.equal(worker.dailyBatches['2026-12-19'].posts[0].comment, 'Base comment');

  // Past day untouched
  assert.equal(worker.dailyBatches['2026-12-18'].completedAt, '2026-12-18T20:00:00.000Z');
  assert.equal(worker.dailyBatches['2026-12-18'].posts[0].validated, true);
  assert.equal(worker.dailyBatches['2026-12-18'].posts[0].addedLink, 'https://example.com/past');

  // Only today_1 unlocked; past_1 & shared_key stay permanently locked
  assert.deepEqual(worker.validatedPostKeys.sort(), ['past_1', 'shared_key']);
  assert.deepEqual(worker.usedPostKeys.sort(), ['past_1', 'shared_key']);
});

test('resetWorkerDailyBatchProgress returns found=false when targetDate has no batch', () => {
  const worker = {
    validatedPostKeys: ['past_1'],
    usedPostKeys: ['past_1'],
    dailyBatches: {},
  };
  const result = resetWorkerDailyBatchProgress(worker, '2026-12-19');
  assert.equal(result.found, false);
  assert.deepEqual(worker.validatedPostKeys, ['past_1']);
});
