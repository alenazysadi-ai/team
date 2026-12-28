import test from 'node:test';
import assert from 'node:assert/strict';
import { pruneExpiredGeneratedHtml } from './htmlRetention.ts';

test('prunes ONLY generatedHtml and generatedArticle from past days while preserving today and all history', () => {
  const workers: Record<string, {
    id: string;
    dailyBatches: Record<string, {
      posts: Array<{
        postId: string;
        validated: boolean;
        addedLink: string;
        comment: string;
        generatedHtml?: string | null;
        generatedArticle?: { finalTitle: string } | null;
      }>;
    }>;
  }> = {
    w1: {
      id: 'w1',
      dailyBatches: {
        '2026-12-18': {
          posts: [
            {
              postId: 'CD100',
              validated: true,
              addedLink: 'https://example.com/cd100.html',
              comment: 'Keep my comment',
              generatedHtml: '<div>old html</div>',
              generatedArticle: { finalTitle: 'Old Title' },
            },
          ],
        },
        '2026-12-19': {
          posts: [
            {
              postId: 'CD200',
              validated: false,
              addedLink: '',
              comment: 'Today comment',
              generatedHtml: '<div>today html</div>',
              generatedArticle: { finalTitle: 'Today Title' },
            },
          ],
        },
      },
    },
  };

  const first = pruneExpiredGeneratedHtml(workers, '2026-12-19');
  assert.equal(first.prunedCount, 1);
  assert.deepEqual(first.affectedWorkers, ['w1']);
  assert.deepEqual(first.affectedDates, ['2026-12-18']);

  // Past-day HTML removed, ALL other fields strictly intact
  const oldPost = workers.w1.dailyBatches['2026-12-18'].posts[0];
  assert.equal(oldPost.generatedHtml, undefined);
  assert.equal(oldPost.generatedArticle, undefined);
  assert.equal(oldPost.postId, 'CD100');
  assert.equal(oldPost.validated, true);
  assert.equal(oldPost.addedLink, 'https://example.com/cd100.html');
  assert.equal(oldPost.comment, 'Keep my comment');

  // Today's HTML completely untouched
  const todayPost = workers.w1.dailyBatches['2026-12-19'].posts[0];
  assert.equal(todayPost.generatedHtml, '<div>today html</div>');
  assert.deepEqual(todayPost.generatedArticle, { finalTitle: 'Today Title' });

  // Idempotent on second run
  const second = pruneExpiredGeneratedHtml(workers, '2026-12-19');
  assert.equal(second.prunedCount, 0);
});

test('does nothing if currentDate is malformed', () => {
  const workers = {
    w1: {
      id: 'w1',
      dailyBatches: {
        '2026-12-18': {
          posts: [{ generatedHtml: '<p>x</p>', generatedArticle: { title: 'x' } }],
        },
      },
    },
  };
  const res = pruneExpiredGeneratedHtml(workers, 'invalid');
  assert.equal(res.prunedCount, 0);
  assert.equal(workers.w1.dailyBatches['2026-12-18'].posts[0].generatedHtml, '<p>x</p>');
});
