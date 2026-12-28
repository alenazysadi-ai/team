import test from 'node:test';
import assert from 'node:assert/strict';
import {
  computeBackupFingerprint,
  decodeWorkflowBackupFromDocs,
  encodeWorkflowBackupToDocs,
  isFreshEmptyStore,
} from './workflowCloudCodec.ts';

test('isFreshEmptyStore detects freshly wiped store and protects populated stores', () => {
  assert.equal(
    isFreshEmptyStore({
      sharedSheets: [],
      workers: [
        { usedPostCount: 0, today: { validated: 0 }, lastSyncStats: { remainingFreshPosts: 0 } },
        { usedPostCount: 0, today: { validated: 0 }, lastSyncStats: { remainingFreshPosts: 0 } },
      ],
    }),
    true
  );

  assert.equal(
    isFreshEmptyStore({
      sharedSheets: [{ id: 'sh_1' }],
      workers: [{ usedPostCount: 0, today: { validated: 0 }, lastSyncStats: { remainingFreshPosts: 0 } }],
    }),
    false
  );

  assert.equal(
    isFreshEmptyStore({
      sharedSheets: [],
      workers: [{ usedPostCount: 1, today: { validated: 0 }, lastSyncStats: { remainingFreshPosts: 0 } }],
    }),
    false
  );

  assert.equal(
    isFreshEmptyStore({
      sharedSheets: [],
      workers: [{ usedPostCount: 0, today: { validated: 2 }, lastSyncStats: { remainingFreshPosts: 0 } }],
    }),
    false
  );
});

test('encode/decode round-trips workers, queued posts, daily batches, links, and sheets while stripping ephemeral HTML', () => {
  const queuedPosts = Array.from({ length: 30 }, (_, i) => ({
    sourceSheetId: 'sh_main',
    sourceRowNumber: i + 2,
    postKey: `sh_main::post_${i + 1}`,
    postId: `post_${i + 1}`,
    imageRaw: `https://drive.google.com/file/d/id_${i}/view`,
    driveFileId: `drive_id_${i}_abcdef`,
    comment: `Comment ${i + 1}`,
    commentMissing: false,
    sourceTitle: `Title ${i + 1}`,
    sourceStory: `Story body ${i + 1}`,
    addedAt: '2026-12-24T08:00:00.000Z',
  }));

  const exportPayload = {
    version: 4,
    exportedAt: '2026-12-24T08:00:00.000Z',
    timezone: 'Africa/Casablanca',
    publicBaseUrl: 'https://fahdteam.ai.studio',
    backupSheetUrl: 'https://docs.google.com/spreadsheets/d/1rnoQ1UrswfvWPoDaw5AyR5fc-R_TPSZDEjpdRWWLpeo/edit',
    removedDefaultWorkerIds: ['wrk_old'],
    sharedSheets: [
      {
        id: 'sh_main',
        name: 'Story Batch 1',
        sheetUrl: 'https://docs.google.com/spreadsheets/d/abc1234567890/edit',
        spreadsheetId: 'abc1234567890',
        gid: '0',
        totalPosts: 30,
        duplicateIdsSkipped: 2,
        revision: 1,
        replacedCount: 0,
        createdAt: '2026-12-24T07:00:00.000Z',
        updatedAt: '2026-12-24T07:00:00.000Z',
        distribution: {
          wrk_fati: { workerName: 'FATI', assignedCount: 30 },
        },
      },
    ],
    workers: {
      wrk_fati: {
        id: 'wrk_fati',
        accessToken: 'tok_fati_12345',
        name: 'FATI',
        active: true,
        dailyUrlTarget: 15,
        sheetUrl: '',
        createdAt: '2026-12-20T00:00:00.000Z',
        updatedAt: '2026-12-24T08:00:00.000Z',
        queuedPosts,
        validatedPostKeys: ['sh_main::post_0'],
        usedPostKeys: ['sh_main::post_0'],
        dailyBatches: {
          '2026-12-24': {
            date: '2026-12-24',
            dayNumber: 3,
            uniquePostCount: 1,
            carriedOverCount: 0,
            createdAt: '2026-12-24T05:00:00.000Z',
            completedAt: null,
            posts: [
              {
                slot: 1,
                list: 'A',
                listLabel: 'List A',
                originalIndex: 1,
                postId: 'post_0',
                postKey: 'sh_main::post_0',
                stepKey: 'sh_main::post_0::A',
                imageRaw: 'https://drive.google.com/file/d/abc/view',
                driveFileId: 'drive_abc_123456',
                comment: 'Full formatted comment',
                baseComment: 'Base comment',
                commentMissing: false,
                validated: true,
                validatedAt: '2026-12-24T06:00:00.000Z',
                errorNote: null,
                addedLink: 'https://example.com/story.html',
                generatedHtml: '<html>huge ephemeral html</html>',
                generatedArticle: { finalTitle: 'Should be stripped' },
                _sourceTitle: 'Title 0',
                _sourceStory: 'Story 0',
              },
            ],
          },
        },
        lastSyncAt: '2026-12-24T07:55:00.000Z',
        lastSyncError: null,
        lastSyncStats: {
          sheetTotalPosts: 30,
          remainingFreshPosts: 30,
          duplicateRowsSkipped: 2,
        },
      },
    },
  };

  const encoded = encodeWorkflowBackupToDocs(exportPayload, 'uid_123', 'alenazysadi@gmail.com');
  assert.equal(encoded.meta.workerCount, 1);
  assert.equal(encoded.meta.sheetCount, 1);
  assert.equal(encoded.meta.totalQueuedPosts, 30);
  assert.equal(encoded.meta.totalValidatedPosts, 1);
  assert.deepEqual(encoded.meta.removedDefaultWorkerIds, ['wrk_old']);
  // 30 queued posts should be split across 2 chunks (max 25 per chunk)
  assert.equal(encoded.chunksByWorker.wrk_fati.filter((c) => c.kind === 'queuedPosts').length, 2);

  const decoded = decodeWorkflowBackupFromDocs(
    encoded.meta,
    encoded.workers,
    encoded.chunksByWorker,
    encoded.sheets
  ) as Record<string, unknown>;

  assert.equal(decoded.timezone, 'Africa/Casablanca');
  assert.equal(decoded.publicBaseUrl, 'https://fahdteam.ai.studio');
  assert.deepEqual(decoded.removedDefaultWorkerIds, ['wrk_old']);

  const fati = (decoded.workers as Record<string, Record<string, unknown>>).wrk_fati;
  assert.equal(fati.name, 'FATI');
  assert.equal(fati.dailyUrlTarget, 15);
  assert.equal((fati.queuedPosts as unknown[]).length, 30);
  assert.equal(((fati.queuedPosts as Array<Record<string, unknown>>)[0]).postId, 'post_1');
  assert.equal(((fati.queuedPosts as Array<Record<string, unknown>>)[29]).postId, 'post_30');

  const day = (fati.dailyBatches as Record<string, Record<string, unknown>>)['2026-12-24'];
  const post0 = (day.posts as Array<Record<string, unknown>>)[0];
  assert.equal(post0.validated, true);
  assert.equal(post0.addedLink, 'https://example.com/story.html');
  assert.equal(post0.baseComment, 'Base comment');
  assert.equal(post0.generatedHtml, undefined);
  assert.equal(post0.generatedArticle, undefined);
});

test('computeBackupFingerprint ignores exportedAt but changes when progress changes', () => {
  const base = {
    timezone: 'Africa/Casablanca',
    exportedAt: '2026-12-24T08:00:00.000Z',
    sharedSheets: [],
    workers: {
      wrk_fati: {
        name: 'FATI',
        active: true,
        dailyUrlTarget: 20,
        queuedPosts: [],
        validatedPostKeys: [],
        dailyBatches: {
          '2026-12-24': { posts: [{ validated: false }] },
        },
      },
    },
  };
  const sameDifferentExportTime = { ...base, exportedAt: '2026-12-24T09:99:99.000Z' };
  const changedProgress = {
    ...base,
    workers: {
      wrk_fati: {
        ...base.workers.wrk_fati,
        validatedPostKeys: ['p1'],
        dailyBatches: {
          '2026-12-24': { posts: [{ validated: true }] },
        },
      },
    },
  };

  assert.equal(computeBackupFingerprint(base), computeBackupFingerprint(sameDifferentExportTime));
  assert.notEqual(computeBackupFingerprint(base), computeBackupFingerprint(changedProgress));
});
