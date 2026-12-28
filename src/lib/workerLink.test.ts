import test from 'node:test';
import assert from 'node:assert/strict';
import {
  DEFAULT_PUBLIC_BASE_URL,
  buildWorkerShareUrl,
  extractWorkerTokenFromLocation,
  isAiStudioPreviewHost,
  isPrivateDevPreviewHost,
  normalizePublicBaseUrl,
  slugifyWorkerName,
} from './workerLink';

test('slugifyWorkerName creates clean lowercase URL slugs', () => {
  assert.equal(slugifyWorkerName('SOUKAINA Etsy'), 'soukaina-etsy');
  assert.equal(slugifyWorkerName('WIAM'), 'wiam');
  assert.equal(slugifyWorkerName('FATI'), 'fati');
  assert.equal(slugifyWorkerName('SOUKAINA KHTI'), 'soukaina-khti');
  assert.equal(slugifyWorkerName('  Fátì & Co.!!  '), 'fati-co');
  assert.equal(slugifyWorkerName(''), '');
});

test('extractWorkerTokenFromLocation reads ?w=, ?worker=, /w/:token, and /:slug while ignoring reserved paths', () => {
  assert.equal(extractWorkerTokenFromLocation('?w=abc123_XYZ', '/'), 'abc123_XYZ');
  assert.equal(extractWorkerTokenFromLocation('?worker=tok_999&fbclid=123', '/'), 'tok_999');
  assert.equal(extractWorkerTokenFromLocation('', '/w/secretToken12345'), 'secretToken12345');
  assert.equal(extractWorkerTokenFromLocation('', '/w/secretToken12345/'), 'secretToken12345');
  assert.equal(extractWorkerTokenFromLocation('', '/fati'), 'fati');
  assert.equal(extractWorkerTokenFromLocation('', '/soukaina-etsy/'), 'soukaina-etsy');
  assert.equal(extractWorkerTokenFromLocation('?w=token_wins', '/fati'), 'token_wins');
  assert.equal(extractWorkerTokenFromLocation('', '/api'), null);
  assert.equal(extractWorkerTokenFromLocation('', '/admin'), null);
  assert.equal(extractWorkerTokenFromLocation('', '/admin/'), null);
  assert.equal(extractWorkerTokenFromLocation('', '/assets/app.js'), null);
  assert.equal(extractWorkerTokenFromLocation('', '/favicon.ico'), null);
  assert.equal(extractWorkerTokenFromLocation('', '/w'), null);
  assert.equal(extractWorkerTokenFromLocation('?w=   ', '/'), null);
  assert.equal(extractWorkerTokenFromLocation('', '/'), null);
});

test('isPrivateDevPreviewHost and isAiStudioPreviewHost detect AI Studio preview URLs', () => {
  assert.equal(
    isPrivateDevPreviewHost('ais-dev-zk55xmwyaspimp524eflzw-1047920128332.europe-west2.run.app'),
    true
  );
  assert.equal(
    isPrivateDevPreviewHost('ais-pre-zk55xmwyaspimp524eflzw-1047920128332.europe-west2.run.app'),
    false
  );
  assert.equal(
    isAiStudioPreviewHost('ais-dev-zk55xmwyaspimp524eflzw-1047920128332.europe-west2.run.app'),
    true
  );
  assert.equal(
    isAiStudioPreviewHost('ais-pre-zk55xmwyaspimp524eflzw-1047920128332.europe-west2.run.app'),
    true
  );
  assert.equal(isAiStudioPreviewHost('my-app-12345.europe-west2.run.app'), false);
});

test('normalizePublicBaseUrl normalizes origins and rejects invalid inputs', () => {
  assert.equal(
    normalizePublicBaseUrl('https://my-app.run.app/?foo=bar#hash'),
    'https://my-app.run.app'
  );
  assert.equal(normalizePublicBaseUrl('my-app.run.app/'), 'https://my-app.run.app');
  assert.equal(normalizePublicBaseUrl('http://localhost:3000/admin'), 'http://localhost:3000');
  assert.equal(normalizePublicBaseUrl('http://example.com'), null);
  assert.equal(normalizePublicBaseUrl('https://aistudio.google.com/apps/123'), null);
  assert.equal(normalizePublicBaseUrl('https://docs.google.com/spreadsheets/d/abc123/edit'), null);
  assert.equal(normalizePublicBaseUrl('https://drive.google.com/drive/folders/abc'), null);
  assert.equal(normalizePublicBaseUrl('https://sheets.google.com'), null);
  assert.equal(normalizePublicBaseUrl('   '), null);
});

test('buildWorkerShareUrl builds clean slug URLs on custom domain and supports token fallback', () => {
  const devOnly = buildWorkerShareUrl({
    accessToken: 'tok123',
    currentOrigin: 'https://ais-dev-xyz.europe-west2.run.app',
  });
  assert.equal(devOnly.url, 'https://ais-dev-xyz.europe-west2.run.app/?w=tok123');
  assert.equal(devOnly.isPrivateDevLink, true);
  assert.equal(devOnly.usesPublicBaseUrl, false);

  const badGoogleOverride = buildWorkerShareUrl({
    accessToken: 'tok123',
    currentOrigin: 'https://ais-pre-xyz.europe-west2.run.app',
    publicBaseUrl: 'https://docs.google.com',
  });
  assert.equal(badGoogleOverride.url, 'https://ais-pre-xyz.europe-west2.run.app/?w=tok123');
  assert.equal(badGoogleOverride.isPrivateDevLink, false);
  assert.equal(badGoogleOverride.usesPublicBaseUrl, false);

  const slugUrl = buildWorkerShareUrl({
    accessToken: 'tok123',
    workerName: 'SOUKAINA Etsy',
    currentOrigin: 'https://ais-dev-xyz.europe-west2.run.app',
    publicBaseUrl: DEFAULT_PUBLIC_BASE_URL,
  });
  assert.equal(slugUrl.url, 'https://fahdteam.ai.studio/soukaina-etsy');
  assert.equal(slugUrl.isPrivateDevLink, false);
  assert.equal(slugUrl.usesPublicBaseUrl, true);

  const tokenFallback = buildWorkerShareUrl({
    accessToken: 'tok123',
    workerName: 'FATI',
    currentOrigin: 'https://ais-dev-xyz.europe-west2.run.app',
    publicBaseUrl: DEFAULT_PUBLIC_BASE_URL,
    preferToken: true,
  });
  assert.equal(tokenFallback.url, 'https://fahdteam.ai.studio/?w=tok123');

  const reservedName = buildWorkerShareUrl({
    accessToken: 'tok123',
    workerName: 'Admin',
    currentOrigin: 'https://ais-dev-xyz.europe-west2.run.app',
    publicBaseUrl: DEFAULT_PUBLIC_BASE_URL,
  });
  assert.equal(reservedName.url, 'https://fahdteam.ai.studio/?w=tok123');
});
