import test from 'node:test';
import assert from 'node:assert/strict';
import {
  addGroupToList,
  addPageToGroup,
  deleteGroupFromList,
  deletePageFromGroup,
  normalizeAssetUrl,
  sanitizeWorkerGroups,
  updateGroupInList,
  updatePageInGroup,
  validateAssetEntry,
} from './workerAssets.ts';

test('normalizeAssetUrl accepts https/http/bare domains and rejects unsafe schemes', () => {
  assert.equal(normalizeAssetUrl('https://facebook.com/groups/123'), 'https://facebook.com/groups/123');
  assert.equal(normalizeAssetUrl('facebook.com/mypage'), 'https://facebook.com/mypage');
  assert.equal(normalizeAssetUrl('http://example.com/p'), 'http://example.com/p');
  assert.equal(normalizeAssetUrl('javascript:alert(1)'), null);
  assert.equal(normalizeAssetUrl('data:text/html,hi'), null);
  assert.equal(normalizeAssetUrl('not a link'), null);
  assert.equal(normalizeAssetUrl(''), null);
});

test('validateAssetEntry trims valid input and returns clear errors for invalid entries', () => {
  const ok = validateAssetEntry('  My Group  ', 'facebook.com/groups/abc');
  assert.equal(ok.ok, true);
  if (ok.ok) {
    assert.equal(ok.name, 'My Group');
    assert.equal(ok.url, 'https://facebook.com/groups/abc');
  }
  assert.equal(validateAssetEntry('   ', 'https://example.com').ok, false);
  assert.equal(validateAssetEntry('Name', 'javascript:void(0)').ok, false);
});

test('group and nested page CRUD operations keep hierarchy organized', () => {
  let groups = addGroupToList([], 'Group 1', 'https://facebook.com/groups/1', 'grp_1', '2026-12-24T00:00:00Z');
  groups = addGroupToList(groups, 'Group 2', 'https://facebook.com/groups/2', 'grp_2', '2026-12-24T00:01:00Z');
  groups = addPageToGroup(groups, 'grp_1', 'Page A', 'https://facebook.com/pageA', 'pg_a', '2026-12-24T00:02:00Z');
  groups = addPageToGroup(groups, 'grp_1', 'Page B', 'https://facebook.com/pageB', 'pg_b', '2026-12-24T00:03:00Z');

  assert.equal(groups.length, 2);
  assert.equal(groups[0].pages.length, 2);
  assert.equal(groups[1].pages.length, 0);

  groups = updateGroupInList(groups, 'grp_1', 'Main Group', 'https://facebook.com/groups/main');
  assert.equal(groups[0].name, 'Main Group');
  assert.equal(groups[0].pages.length, 2);

  groups = updatePageInGroup(groups, 'grp_1', 'pg_a', 'Page Alpha', 'https://facebook.com/alpha');
  assert.equal(groups[0].pages[0].name, 'Page Alpha');
  assert.equal(groups[0].pages[0].url, 'https://facebook.com/alpha');

  groups = deletePageFromGroup(groups, 'grp_1', 'pg_b');
  assert.equal(groups[0].pages.length, 1);

  groups = deleteGroupFromList(groups, 'grp_2');
  assert.equal(groups.length, 1);
});

test('sanitizeWorkerGroups strips malformed entries and enforces valid URLs', () => {
  const sanitized = sanitizeWorkerGroups([
    null,
    { id: 'bad', name: 'Bad URL', url: 'javascript:alert(1)', pages: [] },
    {
      id: 'grp_ok',
      name: 'Valid Group',
      url: 'facebook.com/groups/ok',
      createdAt: '2026-12-24T00:00:00Z',
      pages: [
        { id: 'pg_bad', name: 'No URL', url: '', createdAt: '2026-12-24T00:00:00Z' },
        { id: 'pg_1', name: 'Valid Page', url: 'facebook.com/page1', createdAt: '2026-12-24T00:00:00Z' },
      ],
    },
  ]);

  assert.equal(sanitized.length, 1);
  assert.equal(sanitized[0].id, 'grp_ok');
  assert.equal(sanitized[0].url, 'https://facebook.com/groups/ok');
  assert.equal(sanitized[0].pages.length, 1);
  assert.equal(sanitized[0].pages[0].url, 'https://facebook.com/page1');
});
