import test from 'node:test';
import assert from 'node:assert/strict';
import {
  extractConfigValuesFromMatrix,
  isValidOpenAiApiKeyFormat,
  resolveServerOpenAiKey,
} from './articleConfig.ts';

test('isValidOpenAiApiKeyFormat accepts sk- keys and rejects URLs or malformed values', () => {
  assert.equal(isValidOpenAiApiKeyFormat('sk-proj-1234567890abcdefghijklmnop'), true);
  assert.equal(isValidOpenAiApiKeyFormat('https://example.com/2026/12/story.html'), false);
  assert.equal(isValidOpenAiApiKeyFormat('sk-short'), false);
  assert.equal(isValidOpenAiApiKeyFormat('sk-proj-has spaces inside key 123456'), false);
  assert.equal(isValidOpenAiApiKeyFormat(''), false);
});

test('extractConfigValuesFromMatrix ignores .html URLs in OPENAI_API_KEY row', () => {
  const matrix = [
    ['SETTING', 'VALUE'],
    ['OPENAI_API_KEY', 'https://sk.claudzaf.com/2026/12/cd1234-story.html'],
    ['ADSENSE_CODE_1', '<script>ad1</script>'],
  ];
  const extracted = extractConfigValuesFromMatrix(matrix);
  assert.equal(extracted.OPENAI_API_KEY, '');
  assert.equal(extracted.ADSENSE_CODE_1, '<script>ad1</script>');
});

test('resolveServerOpenAiKey skips a misplaced URL in OPENAI_API_KEY env var and falls back to valid Config Sheet key', () => {
  const prev = process.env.OPENAI_API_KEY;
  try {
    process.env.OPENAI_API_KEY = 'https://sk.claudzaf.com/2026/12/cd1234-story.html';
    const resolved = resolveServerOpenAiKey({
      version: 1,
      configSheetUrl: '',
      openaiModel: 'gpt-4o-mini',
      adsenseCodes: ['', '', '', ''],
      syncedOpenAiKey: 'sk-proj-validkey1234567890abcdefghij',
      targetSheet: 'Sheet1',
      lastSyncedAt: null,
      updatedAt: new Date().toISOString(),
    });
    assert.equal(resolved.source, 'config_sheet');
    assert.equal(resolved.invalidEnvKey, true);
    assert.equal(resolved.apiKey, 'sk-proj-validkey1234567890abcdefghij');
  } finally {
    if (prev === undefined) delete process.env.OPENAI_API_KEY;
    else process.env.OPENAI_API_KEY = prev;
  }
});
