import test from 'node:test';
import assert from 'node:assert/strict';
import {
  buildBalancedRoundRobinTargets,
  computeDaysEstimate,
  findDuplicateSharedSheet,
  planUnvalidatedRebalance,
  type RebalanceQueuedItem,
  type RebalanceWorkerLike,
} from './distributionHelpers.ts';

function makeQueued(sheetId: string, id: string, rowNumber: number, addedAt = '2026-12-18T10:00:00Z'): RebalanceQueuedItem {
  return {
    sourceSheetId: sheetId,
    sourceRowNumber: rowNumber,
    postKey: `db_${sheetId}::${id.toLowerCase()}`,
    postId: id,
    imageRaw: `https://example.com/${id}.jpg`,
    driveFileId: '',
    comment: `Comment ${id}`,
    commentMissing: false,
    sourceTitle: `Title ${id}`,
    sourceStory: `Story ${id}`,
    addedAt,
  };
}

test('computeDaysEstimate preserves 20 stories per worker per day pace', () => {
  assert.equal(computeDaysEstimate(20, 1), 1);
  assert.equal(computeDaysEstimate(40, 1), 2);
  assert.equal(computeDaysEstimate(80, 2), 2);
  assert.equal(computeDaysEstimate(100, 2), 2.5);
  assert.equal(computeDaysEstimate(0, 3), 0);
});

test('adding a new worker splits ALL untouched unvalidated posts evenly while strictly locking validated posts', () => {
  const sheet1 = { id: 's1', createdAt: '2026-12-17T08:00:00Z' };
  const sheet2 = { id: 's2', createdAt: '2026-12-18T08:00:00Z' };

  const worker1: RebalanceWorkerLike = {
    id: 'w1',
    name: 'Ahmed',
    active: true,
    validatedPostKeys: ['db_s1::p1', 'db_s1::p2'],
    queuedPosts: [
      // p1 already validated (must be skipped!)
      makeQueued('s1', 'P1', 2, '2026-12-17T08:00:00Z'),
      // 40 more untouched queued posts
      ...Array.from({ length: 20 }, (_, i) => makeQueued('s1', `P${i + 5}`, i + 6, '2026-12-17T08:00:00Z')),
      ...Array.from({ length: 20 }, (_, i) => makeQueued('s2', `Q${i + 1}`, i + 2, '2026-12-18T08:00:00Z')),
    ],
    dailyBatches: {
      '2026-12-18': {
        posts: [
          // P1, P2 validated -> MUST STAY LOCKED to w1
          { ...makeQueued('s1', 'P1', 2), list: 'A', validated: true },
          { ...makeQueued('s1', 'P2', 3), list: 'A', validated: true },
          // P3 has saved blog URL -> started today, MUST STAY LOCKED to w1
          { ...makeQueued('s1', 'P3', 4), list: 'A', validated: false, addedLink: 'https://blog.test/p3' },
          // P4 untouched unvalidated -> eligible to pool and rebalance!
          { ...makeQueued('s1', 'P4', 5), list: 'A', validated: false },
        ],
      },
    },
  };

  const worker2: RebalanceWorkerLike = {
    id: 'w2',
    name: 'Bilal',
    active: true,
    validatedPostKeys: [],
    queuedPosts: [],
    dailyBatches: {},
  };

  const plan = planUnvalidatedRebalance({
    allWorkers: [worker1, worker2],
    sheets: [sheet1, sheet2],
    today: '2026-12-18',
  });

  // 41 untouched posts total (P4 + 20 from s1 + 20 from s2) + 1 locked-started unvalidated on w1 (P3) = 42 total unvalidated
  assert.equal(plan.pooledCount, 41);
  assert.equal(plan.teamValidatedCount, 2);
  assert.deepEqual(plan.lockedTodayUnvalidatedByWorker.w1, ['db_s1::p3']);
  assert.deepEqual(plan.removableTodayKeysByWorker.w1, ['db_s1::p4']);

  // Balanced: both w1 and w2 end up with EXACTLY 21 unvalidated stories each!
  assert.equal(plan.projectedRemainingByWorker.w1, 21); // 1 locked today (P3) + 20 queued
  assert.equal(plan.projectedRemainingByWorker.w2, 21); // 0 locked today + 21 queued
  assert.equal(plan.projectedDaysByWorker.w1, 1.1);
  assert.equal(plan.projectedDaysByWorker.w2, 1.1);

  // Strict zero-duplicate and zero-validated-repeat checks
  const w1Keys = new Set(plan.newQueuedByWorker.w1.map((p) => p.postKey));
  const w2Keys = new Set(plan.newQueuedByWorker.w2.map((p) => p.postKey));
  assert.equal(w1Keys.has('db_s1::p1'), false);
  assert.equal(w1Keys.has('db_s1::p2'), false);
  assert.equal(w2Keys.has('db_s1::p1'), false);
  assert.equal(w2Keys.has('db_s1::p2'), false);
  assert.equal(w1Keys.has('db_s1::p3'), false);
  assert.equal(w2Keys.has('db_s1::p3'), false);

  for (const key of w1Keys) {
    assert.equal(w2Keys.has(key), false, `Duplicate key ${key} assigned to both workers!`);
  }

  // Older sheet (s1) stays strictly FIFO ahead of newer sheet (s2)
  assert.equal(plan.newQueuedByWorker.w2[0].postId, 'P4');
  assert.equal(plan.newQueuedByWorker.w1[plan.newQueuedByWorker.w1.length - 1].sourceSheetId, 's2');
});

test('buildBalancedRoundRobinTargets evens out skewed backlogs before alternating', () => {
  const targets = buildBalancedRoundRobinTargets({
    workerIds: ['w1', 'w2', 'w3'],
    initialUnvalidatedCounts: { w1: 2, w2: 0, w3: 1 },
    itemCount: 6,
  });
  // w2 gets 2 to catch up (0->1->2), w3 gets 1 (1->2), then w1/w2/w3 each get 1 => final: 3,3,3
  const counts = targets.reduce<Record<string, number>>((acc, id) => {
    acc[id] = (acc[id] || 0) + 1;
    return acc;
  }, {});
  assert.equal(counts.w1 + 2, 3);
  assert.equal(counts.w2 + 0, 3);
  assert.equal(counts.w3 + 1, 3);
});

test('findDuplicateSharedSheet blocks duplicate sheet ID + gid across URL variants and allows different tabs or replace self', () => {
  const existing = [
    {
      id: 'sht_1',
      name: 'Stories Batch 1',
      spreadsheetId: '1abcDEFghiJKLmnoPQR',
      gid: '0',
      sheetUrl: 'https://docs.google.com/spreadsheets/d/1abcDEFghiJKLmnoPQR/edit?gid=0#gid=0',
    },
    {
      id: 'sht_2',
      name: 'Stories Tab 2',
      spreadsheetId: '1abcDEFghiJKLmnoPQR',
      gid: '123456',
      sheetUrl: 'https://docs.google.com/spreadsheets/d/1abcDEFghiJKLmnoPQR/edit#gid=123456',
    },
  ];

  // Same spreadsheet ID with default missing gid matches gid=0
  const dupDefault = findDuplicateSharedSheet(existing, {
    spreadsheetId: '1abcDEFghiJKLmnoPQR',
    gid: '',
    sheetUrl: 'https://docs.google.com/spreadsheets/d/1abcDEFghiJKLmnoPQR/edit?usp=sharing',
  });
  assert.equal(dupDefault?.id, 'sht_1');

  // Same tab gid=123456 matches sht_2
  const dupTab2 = findDuplicateSharedSheet(existing, {
    spreadsheetId: '1abcDEFghiJKLmnoPQR',
    gid: '123456',
    sheetUrl: 'https://docs.google.com/spreadsheets/d/1abcDEFghiJKLmnoPQR/edit?gid=123456',
  });
  assert.equal(dupTab2?.id, 'sht_2');

  // Different tab gid=999999 is allowed
  const differentTab = findDuplicateSharedSheet(existing, {
    spreadsheetId: '1abcDEFghiJKLmnoPQR',
    gid: '999999',
    sheetUrl: 'https://docs.google.com/spreadsheets/d/1abcDEFghiJKLmnoPQR/edit#gid=999999',
  });
  assert.equal(differentTab, null);

  // Replace Sheet allows replacing sht_1 with its own URL, but blocks using sht_2's URL
  const replaceSelf = findDuplicateSharedSheet(
    existing,
    { spreadsheetId: '1abcDEFghiJKLmnoPQR', gid: '0' },
    'sht_1'
  );
  assert.equal(replaceSelf, null);

  const replaceWithOther = findDuplicateSharedSheet(
    existing,
    { spreadsheetId: '1abcDEFghiJKLmnoPQR', gid: '123456' },
    'sht_1'
  );
  assert.equal(replaceWithOther?.id, 'sht_2');
});

