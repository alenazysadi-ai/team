export interface PrunablePostStep {
  generatedHtml?: string | null;
  generatedArticle?: unknown;
}

export interface PrunableWorker {
  id: string;
  dailyBatches: Record<string, { posts: PrunablePostStep[] } | undefined>;
}

export interface PruneGeneratedHtmlResult {
  prunedCount: number;
  affectedWorkers: string[];
  affectedDates: string[];
}

/**
 * Deletes ONLY generated HTML / generatedArticle payloads from past-day batches
 * (batchDate < currentDate). Strictly preserves:
 * - ALL batches for currentDate (so workers keep today's HTMLs all day across refreshes)
 * - ALL tracking/validation fields on past-day batches (validated, validatedAt, addedLink, comment, etc.)
 */
export function pruneExpiredGeneratedHtml(
  workers: Record<string, PrunableWorker>,
  currentDate: string
): PruneGeneratedHtmlResult {
  const cleanToday = (currentDate || '').trim();
  if (!/^\d{4}-\d{2}-\d{2}$/.test(cleanToday)) {
    return { prunedCount: 0, affectedWorkers: [], affectedDates: [] };
  }

  let prunedCount = 0;
  const affectedWorkers = new Set<string>();
  const affectedDates = new Set<string>();

  for (const [workerKey, worker] of Object.entries(workers || {})) {
    const batches = worker?.dailyBatches;
    if (!batches || typeof batches !== 'object') continue;

    for (const [batchDate, batch] of Object.entries(batches)) {
      if (!/^\d{4}-\d{2}-\d{2}$/.test(batchDate)) continue;
      if (batchDate >= cleanToday) continue; // Keep today's (and any future) generated HTML intact
      if (!batch || !Array.isArray(batch.posts)) continue;

      for (const step of batch.posts) {
        if (!step || typeof step !== 'object') continue;
        let stepChanged = false;
        if ('generatedHtml' in step && step.generatedHtml !== undefined) {
          delete step.generatedHtml;
          stepChanged = true;
        }
        if ('generatedArticle' in step && step.generatedArticle !== undefined) {
          delete step.generatedArticle;
          stepChanged = true;
        }
        if (stepChanged) {
          prunedCount += 1;
          affectedWorkers.add(worker.id || workerKey);
          affectedDates.add(batchDate);
        }
      }
    }
  }

  return {
    prunedCount,
    affectedWorkers: Array.from(affectedWorkers),
    affectedDates: Array.from(affectedDates).sort(),
  };
}
