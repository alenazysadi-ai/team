import test from 'node:test';
import assert from 'node:assert/strict';
import {
  DEFAULT_WORKERS,
  ensureDefaultWorkers,
  isDefaultWorkerId,
} from './defaultWorkers.ts';

function makeTokenGen() {
  let seq = 0;
  return () => `tok_${++seq}`;
}

test('seeds all 4 default workers on an empty store with exact names and unique tokens', () => {
  const workers: Record<string, { id: string; name: string; active?: boolean; accessToken?: string }> = {};
  const result = ensureDefaultWorkers(workers, {
    generateAccessToken: makeTokenGen(),
    now: '2026-12-18T14:53:00.000Z',
  });

  assert.equal(result.changed, true);
  assert.equal(result.addedIds.length, 4);
  assert.deepEqual(
    Object.values(workers).map((w) => w.name),
    ['SOUKAINA Etsy', 'WIAM', 'FATI', 'SOUKAINA KHTI']
  );

  const tokens = new Set(Object.values(workers).map((w) => w.accessToken));
  assert.equal(tokens.size, 4);
  for (const w of Object.values(workers)) {
    assert.equal(w.active, true);
    assert.equal(isDefaultWorkerId(w.id), true);
  }
});

test('is idempotent and preserves existing worker tokens and unrelated workers', () => {
  const workers: Record<string, { id: string; name: string; accessToken?: string }> = {
    wrk_custom: { id: 'wrk_custom', name: 'OTHER WORKER', accessToken: 'keep_custom' },
  };
  const first = ensureDefaultWorkers(workers, { generateAccessToken: makeTokenGen() });
  assert.equal(first.changed, true);
  assert.equal(Object.keys(workers).length, 5);

  const soukainaToken = workers.wrk_soukaina_etsy.accessToken;
  const second = ensureDefaultWorkers(workers, { generateAccessToken: makeTokenGen() });
  assert.equal(second.changed, false);
  assert.deepEqual(second.addedIds, []);
  assert.equal(workers.wrk_soukaina_etsy.accessToken, soukainaToken);
  assert.equal(workers.wrk_custom.accessToken, 'keep_custom');
});

test('does not duplicate default workers if same name already exists with different casing/spacing', () => {
  const workers: Record<string, { id: string; name: string; accessToken?: string }> = {
    wrk_manual_1: { id: 'wrk_manual_1', name: '  soukaina   etsy  ', accessToken: 'manual_tok' },
  };
  const result = ensureDefaultWorkers(workers, { generateAccessToken: makeTokenGen() });
  assert.equal(result.changed, true);
  assert.equal(result.addedIds.length, 3);
  assert.equal(workers.wrk_soukaina_etsy, undefined);
  assert.equal(workers.wrk_manual_1.accessToken, 'manual_tok');
});

test('honors explicitly removed default worker IDs', () => {
  const workers: Record<string, { id: string; name: string }> = {};
  const result = ensureDefaultWorkers(workers, {
    removedDefaultWorkerIds: ['wrk_fati'],
    generateAccessToken: makeTokenGen(),
  });
  assert.equal(result.changed, true);
  assert.equal(result.addedIds.length, 3);
  assert.equal(workers.wrk_fati, undefined);
  assert.equal(Object.keys(workers).length, DEFAULT_WORKERS.length - 1);
});
