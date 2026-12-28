import test from 'node:test';
import assert from 'node:assert/strict';
import {
  BACKUP_HEADER_SPECS,
  SOURCE_HEADER_SPECS,
  buildDriveFileLink,
  classifyGoogleSheetsHttpError,
  findBackupRowByPostId,
  planHeaderAdditions,
  resolveVerifiedSourceRowNumber,
} from './sheetsWriteHelpers.ts';

test('planHeaderAdditions adds missing source write-back headers without colliding with COMMENT or IMAGE URL', () => {
  const existing = ['ID', 'TITLE', 'STORY', 'IMAGE URL', 'COMMENT'];
  const plan = planHeaderAdditions(existing, SOURCE_HEADER_SPECS);

  assert.equal(plan.colIndexByKey.url, 5);
  assert.equal(plan.colIndexByKey.link, 6);
  assert.equal(plan.colIndexByKey.finalComment, 7);
  assert.equal(plan.colIndexByKey.worker, 8);
  assert.equal(plan.colIndexByKey.status, 9);
  assert.equal(plan.colIndexByKey.validatedAt, 10);
  // Original columns untouched
  assert.equal(plan.updatedHeaders[3], 'IMAGE URL');
  assert.equal(plan.updatedHeaders[4], 'COMMENT');
  assert.deepEqual(
    plan.headerAdditions.map((a) => a.header),
    ['URL', 'LINK', 'FINAL_COMMENT', 'WORKER', 'STATUS', 'VALIDATED_AT']
  );
});

test('planHeaderAdditions preserves existing backup headers and appends only missing ones', () => {
  const existing = ['ID', 'TITLE', 'EXTRA_COL', 'URL', 'STATUS'];
  const plan = planHeaderAdditions(existing, BACKUP_HEADER_SPECS);

  assert.equal(plan.colIndexByKey.id, 0);
  assert.equal(plan.colIndexByKey.title, 1);
  assert.equal(plan.colIndexByKey.url, 3);
  assert.equal(plan.colIndexByKey.status, 4);
  assert.equal(plan.updatedHeaders[2], 'EXTRA_COL');
  assert.equal(plan.colIndexByKey.story, 5);
  assert.equal(plan.colIndexByKey.image, 6);
  assert.equal(plan.updatedHeaders[6], 'IMAGE');
  assert.equal(plan.colIndexByKey.driveLink, 7);
  assert.equal(plan.updatedHeaders[7], 'image');
  assert.equal(plan.colIndexByKey.comment, 8);
  assert.equal(plan.colIndexByKey.link, 9);
  assert.equal(plan.colIndexByKey.worker, 10);
  assert.equal(plan.colIndexByKey.validatedAt, 11);

  const liveHeaders = ['ID', 'TITLE', 'STORY', 'LINK', 'DRIVE_IMAGE', 'COMMENT', 'WORKER', 'STATUS', 'VALIDATED_AT', 'URL', 'IMAGE', 'image'];
  const livePlan = planHeaderAdditions(liveHeaders, BACKUP_HEADER_SPECS);
  assert.equal(livePlan.headerAdditions.length, 0);
  assert.equal(livePlan.colIndexByKey.image, 10);
  assert.equal(livePlan.colIndexByKey.driveLink, 11);
});

test('resolveVerifiedSourceRowNumber verifies sourceRowNumber and falls back to exact postId scan (never guesses)', () => {
  const rows = [
    ['ID', 'TITLE', 'STORY', 'IMAGE URL', 'COMMENT'],
    ['CD1001', 'Title 1', 'Story 1', 'https://drive.google.com/file/d/aaaaaaaaaaaa/view', 'Comment 1'],
    ['CD1002', 'Title 2', 'Story 2', 'https://drive.google.com/file/d/bbbbbbbbbbbb/view', 'Comment 2'],
    ['CD1003', 'Title 3', 'Story 3', 'https://drive.google.com/file/d/cccccccccccc/view', 'Comment 3'],
  ];

  // Matching hint
  assert.deepEqual(
    resolveVerifiedSourceRowNumber({ rows, postId: 'CD1002', sourceRowNumber: 3 }),
    { rowNumber: 3, matchedBy: 'hinted_id' }
  );

  // Stale/wrong hint -> finds true row by exact ID scan
  assert.deepEqual(
    resolveVerifiedSourceRowNumber({ rows, postId: 'CD1003', sourceRowNumber: 2 }),
    { rowNumber: 4, matchedBy: 'scan_id' }
  );

  // Missing post ID when ID column exists -> returns -1 (refuses to guess!)
  assert.deepEqual(
    resolveVerifiedSourceRowNumber({
      rows,
      postId: 'CD9999',
      sourceRowNumber: 2,
      imageRaw: 'https://drive.google.com/file/d/aaaaaaaaaaaa/view',
      baseComment: 'Comment 1',
    }),
    { rowNumber: -1, matchedBy: 'none' }
  );
});

test('findBackupRowByPostId matches case-insensitively and returns -1 when absent', () => {
  const rows = [
    ['ID', 'TITLE', 'URL'],
    ['CD1001', 'First', 'https://blog.test/1'],
    ['CD1002', 'Second', 'https://blog.test/2'],
  ];

  assert.equal(findBackupRowByPostId(rows, 0, 'cd1002'), 3);
  assert.equal(findBackupRowByPostId(rows, 0, 'CD1001'), 2);
  assert.equal(findBackupRowByPostId(rows, 0, 'CD7777'), -1);
});

test('buildDriveFileLink returns canonical Drive URL when valid ID exists else blank', () => {
  assert.equal(
    buildDriveFileLink('1AbCdEfGhIjKlMnOpQr', ''),
    'https://drive.google.com/file/d/1AbCdEfGhIjKlMnOpQr/view'
  );
  assert.equal(
    buildDriveFileLink('', 'https://drive.google.com/open?id=1AbCdEfGhIjKlMnOpQr'),
    'https://drive.google.com/file/d/1AbCdEfGhIjKlMnOpQr/view'
  );
  assert.equal(buildDriveFileLink('', 'https://example.com/photo.jpg'), '');
  assert.equal(buildDriveFileLink('', ''), '');
});

test('classifyGoogleSheetsHttpError produces clear sheet-specific messages', () => {
  const msg403 = classifyGoogleSheetsHttpError({
    status: 403,
    serviceAccountEmail: 'bot@proj.iam.gserviceaccount.com',
    sheetLabel: 'Backup Sheet',
    action: 'write',
  });
  assert.match(msg403, /Backup Sheet/);
  assert.match(msg403, /403/);
  assert.match(msg403, /bot@proj\.iam\.gserviceaccount\.com/);

  const msg401 = classifyGoogleSheetsHttpError({
    status: 401,
    sheetLabel: 'Original Story Sheet',
    action: 'read',
  });
  assert.match(msg401, /Original Story Sheet/);
  assert.match(msg401, /401/);
  assert.match(msg401, /GOOGLE_SERVICE_ACCOUNT_JSON/);
});
