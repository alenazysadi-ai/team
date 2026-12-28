export const STORIES_PER_WORKER_PER_DAY = 20;
export const STEPS_PER_WORKER_PER_DAY = 40;

export interface RebalanceQueuedItem {
  sourceSheetId: string;
  sourceRowNumber?: number;
  postKey: string;
  postId: string;
  imageRaw: string;
  driveFileId: string;
  comment: string;
  commentMissing: boolean;
  sourceTitle: string;
  sourceStory: string;
  addedAt: string;
}

export interface RebalanceDailyStepLike {
  list?: 'A' | 'B';
  postId: string;
  postKey: string;
  sourceSheetId?: string | null;
  sourceRowNumber?: number | null;
  carriedOverFromDate?: string | null;
  imageRaw: string;
  driveFileId: string;
  comment: string;
  baseComment?: string;
  commentMissing: boolean;
  validated: boolean;
  errorNote?: string | null;
  addedLink?: string | null;
  generatedArticle?: unknown;
  _sourceTitle?: string;
  _sourceStory?: string;
}

export interface RebalanceWorkerLike {
  id: string;
  name: string;
  active: boolean;
  queuedPosts: RebalanceQueuedItem[];
  validatedPostKeys: string[];
  dailyBatches: Record<string, { posts: RebalanceDailyStepLike[] } | undefined>;
}

export interface RebalanceSheetMetaLike {
  id: string;
  createdAt: string;
}

export function computeDaysEstimate(storyCount: number, workerCount = 1): number {
  if (storyCount <= 0 || workerCount <= 0) return 0;
  return Number((storyCount / (workerCount * STORIES_PER_WORKER_PER_DAY)).toFixed(1));
}

export function isDailyPostStartedOrValidated(stepsForPost: RebalanceDailyStepLike[]): boolean {
  return stepsForPost.some(
    (s) =>
      Boolean(s.validated) ||
      Boolean(s.addedLink && s.addedLink.trim()) ||
      Boolean(s.generatedArticle)
  );
}

/**
 * Collects every postKey that ANY worker has EVER validated (in validatedPostKeys
 * or in any daily batch step). Validated posts are strictly forbidden to repeat or move.
 */
export function collectTeamValidatedPostKeys(workers: RebalanceWorkerLike[]): Set<string> {
  const locked = new Set<string>();
  for (const w of workers) {
    for (const key of w.validatedPostKeys || []) {
      if (key) locked.add(key);
    }
    for (const batch of Object.values(w.dailyBatches || {})) {
      for (const step of batch?.posts || []) {
        if (step.validated && step.postKey) {
          locked.add(step.postKey);
        }
      }
    }
  }
  return locked;
}

/**
 * Assigns new items across active workers so total unvalidated backlog per worker
 * stays balanced (always assigning the next item to the worker with the lowest
 * projected unvalidated count, breaking ties by stable sorted order).
 */
export function buildBalancedRoundRobinTargets(params: {
  workerIds: string[];
  initialUnvalidatedCounts: Record<string, number>;
  itemCount: number;
}): string[] {
  const { workerIds, initialUnvalidatedCounts, itemCount } = params;
  if (workerIds.length === 0 || itemCount <= 0) return [];

  const counts: Record<string, number> = {};
  for (const id of workerIds) {
    counts[id] = Math.max(0, initialUnvalidatedCounts[id] || 0);
  }

  const targets: string[] = [];
  for (let i = 0; i < itemCount; i++) {
    let chosenId = workerIds[0];
    let bestCount = counts[chosenId];
    for (let j = 1; j < workerIds.length; j++) {
      const candidateId = workerIds[j];
      const candidateCount = counts[candidateId];
      if (candidateCount < bestCount) {
        bestCount = candidateCount;
        chosenId = candidateId;
      }
    }
    targets.push(chosenId);
    counts[chosenId] = bestCount + 1;
  }
  return targets;
}

export interface UnvalidatedRebalancePlan {
  teamValidatedCount: number;
  pooledCount: number;
  skippedValidatedCount: number;
  lockedTodayUnvalidatedByWorker: Record<string, string[]>;
  removableTodayKeysByWorker: Record<string, string[]>;
  newQueuedByWorker: Record<string, RebalanceQueuedItem[]>;
  projectedRemainingByWorker: Record<string, number>;
  projectedDaysByWorker: Record<string, number>;
  distributionBySheet: Record<string, Record<string, { workerName: string; assignedCount: number }>>;
}

/**
 * Pure planner that redistributes ALL untouched unvalidated posts evenly across
 * all active workers while guaranteeing:
 *   1. ZERO validated posts are ever moved, reassigned, or repeated.
 *   2. Posts already started today (saved URL or generated HTML) stay locked to their worker.
 *   3. Older Story Database Sheets stay FIFO ahead of newer Story Database Sheets.
 *   4. Zero duplicate postKeys across workers.
 */
export function planUnvalidatedRebalance(params: {
  allWorkers: RebalanceWorkerLike[];
  sheets: RebalanceSheetMetaLike[];
  today: string;
}): UnvalidatedRebalancePlan {
  const { allWorkers, sheets, today } = params;
  const activeWorkers = allWorkers
    .filter((w) => w.active)
    .slice()
    .sort((a, b) => a.name.localeCompare(b.name) || a.id.localeCompare(b.id));

  const sheetCreatedAtOrder = new Map<string, number>();
  sheets
    .slice()
    .sort((a, b) => (a.createdAt || '').localeCompare(b.createdAt || '') || a.id.localeCompare(b.id))
    .forEach((s, idx) => sheetCreatedAtOrder.set(s.id, idx));

  const teamValidated = collectTeamValidatedPostKeys(allWorkers);
  const lockedTodayUnvalidatedByWorker: Record<string, string[]> = {};
  const removableTodayKeysByWorker: Record<string, string[]> = {};
  const globallyLockedTodayKeys = new Set<string>();
  const newQueuedByWorker: Record<string, RebalanceQueuedItem[]> = {};

  for (const w of activeWorkers) {
    lockedTodayUnvalidatedByWorker[w.id] = [];
    removableTodayKeysByWorker[w.id] = [];
    newQueuedByWorker[w.id] = [];

    const todaySteps = w.dailyBatches[today]?.posts || [];
    const byPostKey = new Map<string, RebalanceDailyStepLike[]>();
    for (const s of todaySteps) {
      if (!s.postKey) continue;
      const arr = byPostKey.get(s.postKey) || [];
      arr.push(s);
      byPostKey.set(s.postKey, arr);
    }

    for (const [postKey, steps] of byPostKey.entries()) {
      if (isDailyPostStartedOrValidated(steps)) {
        globallyLockedTodayKeys.add(postKey);
        const isValidated = steps.some((s) => Boolean(s.validated)) || teamValidated.has(postKey);
        if (!isValidated) {
          lockedTodayUnvalidatedByWorker[w.id].push(postKey);
        }
      } else {
        // Untouched unvalidated post in today's batch -> eligible for fair rebalance pool
        removableTodayKeysByWorker[w.id].push(postKey);
      }
    }
  }

  // Gather ALL untouched unvalidated posts from active workers' today batches + queuedPosts
  // (deduplicated strictly by postKey, excluding teamValidated and globallyLockedTodayKeys).
  interface PooledEntry {
    item: RebalanceQueuedItem;
    sheetOrder: number;
    rowNum: number;
    addedAt: string;
    seq: number;
  }

  const pooledByKey = new Map<string, PooledEntry>();
  let skippedValidatedCount = 0;
  let seq = 0;

  const tryAddToPool = (item: RebalanceQueuedItem) => {
    if (!item.postKey) return;
    if (teamValidated.has(item.postKey)) {
      skippedValidatedCount += 1;
      return;
    }
    if (globallyLockedTodayKeys.has(item.postKey)) {
      return;
    }
    if (pooledByKey.has(item.postKey)) {
      return;
    }
    const sheetOrder = item.sourceSheetId
      ? sheetCreatedAtOrder.get(item.sourceSheetId) ?? Number.MAX_SAFE_INTEGER
      : Number.MAX_SAFE_INTEGER;
    const rowNum =
      typeof item.sourceRowNumber === 'number' && Number.isFinite(item.sourceRowNumber)
        ? item.sourceRowNumber
        : Number.MAX_SAFE_INTEGER;

    pooledByKey.set(item.postKey, {
      item,
      sheetOrder,
      rowNum,
      addedAt: item.addedAt || '',
      seq: seq++,
    });
  };

  for (const w of activeWorkers) {
    // 1. Untouched posts currently in today's batch first (keeps active FIFO items up front)
    const todaySteps = w.dailyBatches[today]?.posts || [];
    const removableSet = new Set(removableTodayKeysByWorker[w.id]);
    const queuedMap = new Map((w.queuedPosts || []).map((q) => [q.postKey, q]));

    for (const step of todaySteps) {
      if (step.list && step.list !== 'A') continue;
      if (!removableSet.has(step.postKey)) continue;
      const existingQ = queuedMap.get(step.postKey);
      tryAddToPool({
        sourceSheetId: existingQ?.sourceSheetId || step.sourceSheetId || '',
        sourceRowNumber:
          existingQ?.sourceRowNumber ?? (typeof step.sourceRowNumber === 'number' ? step.sourceRowNumber : undefined),
        postKey: step.postKey,
        postId: existingQ?.postId || step.postId,
        imageRaw: existingQ?.imageRaw || step.imageRaw,
        driveFileId: existingQ?.driveFileId || step.driveFileId,
        comment: existingQ?.comment || step.baseComment || step.comment,
        commentMissing: existingQ?.commentMissing ?? step.commentMissing,
        sourceTitle: existingQ?.sourceTitle || step._sourceTitle || '',
        sourceStory: existingQ?.sourceStory || step._sourceStory || '',
        addedAt: existingQ?.addedAt || '',
      });
    }

    // 2. All queued posts for this worker
    for (const q of w.queuedPosts || []) {
      tryAddToPool(q);
    }
  }

  const pooledEntries = Array.from(pooledByKey.values()).sort((a, b) => {
    if (a.sheetOrder !== b.sheetOrder) return a.sheetOrder - b.sheetOrder;
    if (a.addedAt !== b.addedAt) return a.addedAt.localeCompare(b.addedAt);
    if (a.rowNum !== b.rowNum) return a.rowNum - b.rowNum;
    return a.seq - b.seq;
  });

  const workerIds = activeWorkers.map((w) => w.id);
  const initialUnvalidatedCounts: Record<string, number> = {};
  for (const w of activeWorkers) {
    initialUnvalidatedCounts[w.id] = lockedTodayUnvalidatedByWorker[w.id].length;
  }

  const targets = buildBalancedRoundRobinTargets({
    workerIds,
    initialUnvalidatedCounts,
    itemCount: pooledEntries.length,
  });

  for (let i = 0; i < pooledEntries.length; i++) {
    const targetWorkerId = targets[i];
    newQueuedByWorker[targetWorkerId].push(pooledEntries[i].item);
  }

  const projectedRemainingByWorker: Record<string, number> = {};
  const projectedDaysByWorker: Record<string, number> = {};
  for (const w of activeWorkers) {
    const totalRemaining =
      lockedTodayUnvalidatedByWorker[w.id].length + newQueuedByWorker[w.id].length;
    projectedRemainingByWorker[w.id] = totalRemaining;
    projectedDaysByWorker[w.id] = computeDaysEstimate(totalRemaining, 1);
  }

  // Recompute accurate per-sheet worker distribution counts (validated + locked today + queued)
  const distributionBySheet: Record<
    string,
    Record<string, { workerName: string; assignedCount: number }>
  > = {};
  const activeById = new Map(activeWorkers.map((w) => [w.id, w]));

  for (const s of sheets) {
    const dist: Record<string, { workerName: string; assignedCount: number }> = {};
    for (const w of allWorkers) {
      const seenForWorker = new Set<string>();
      for (const batch of Object.values(w.dailyBatches || {})) {
        for (const step of batch?.posts || []) {
          if (step.sourceSheetId === s.id && (step.validated || globallyLockedTodayKeys.has(step.postKey))) {
            seenForWorker.add(step.postKey);
          }
        }
      }
      if (activeById.has(w.id)) {
        for (const q of newQueuedByWorker[w.id] || []) {
          if (q.sourceSheetId === s.id) {
            seenForWorker.add(q.postKey);
          }
        }
      } else {
        for (const q of w.queuedPosts || []) {
          if (q.sourceSheetId === s.id && !teamValidated.has(q.postKey)) {
            seenForWorker.add(q.postKey);
          }
        }
      }
      if (seenForWorker.size > 0) {
        dist[w.id] = { workerName: w.name, assignedCount: seenForWorker.size };
      }
    }
    distributionBySheet[s.id] = dist;
  }

  return {
    teamValidatedCount: teamValidated.size,
    pooledCount: pooledEntries.length,
    skippedValidatedCount,
    lockedTodayUnvalidatedByWorker,
    removableTodayKeysByWorker,
    newQueuedByWorker,
    projectedRemainingByWorker,
    projectedDaysByWorker,
    distributionBySheet,
  };
}

export interface SharedSheetRefLike {
  id: string;
  name: string;
  spreadsheetId: string;
  gid?: string;
  sheetUrl: string;
}

function normalizeSheetUrlFallback(url: string): string {
  return (url || '')
    .trim()
    .toLowerCase()
    .replace(/[?&]usp=[^&#]*/gi, '')
    .replace(/[?&]+$/, '')
    .replace(/\/+$/, '');
}

/**
 * Checks whether a candidate Google Sheet (by canonical spreadsheetId + gid,
 * defaulting missing gid to '0', or normalized URL fallback) already exists
 * in the list of added Story Database Sheets.
 */
export function findDuplicateSharedSheet<T extends SharedSheetRefLike>(
  existingSheets: T[],
  candidate: { spreadsheetId?: string; gid?: string; sheetUrl?: string },
  excludeSheetId?: string
): T | null {
  const candId = (candidate.spreadsheetId || '').trim();
  const candGid = (candidate.gid || '').trim() || '0';
  const candUrl = normalizeSheetUrlFallback(candidate.sheetUrl || '');

  for (const sheet of existingSheets) {
    if (excludeSheetId && sheet.id === excludeSheetId) continue;

    const existingId = (sheet.spreadsheetId || '').trim();
    const existingGid = (sheet.gid || '').trim() || '0';

    if (candId && existingId && candId === existingId && candGid === existingGid) {
      return sheet;
    }

    if (candUrl) {
      const existingUrl = normalizeSheetUrlFallback(sheet.sheetUrl || '');
      if (existingUrl && existingUrl === candUrl) {
        return sheet;
      }
    }
  }

  return null;
}

