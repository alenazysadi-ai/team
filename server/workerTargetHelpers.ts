export const DEFAULT_DAILY_URL_TARGET = 20;
export const MIN_DAILY_URL_TARGET = 1;
export const MAX_DAILY_URL_TARGET = 100;

export function normalizeDailyUrlTarget(
  raw: unknown,
  fallback: number = DEFAULT_DAILY_URL_TARGET
): number {
  const num =
    typeof raw === 'number'
      ? raw
      : typeof raw === 'string' && raw.trim() !== ''
      ? Number(raw.trim())
      : NaN;
  if (!Number.isFinite(num)) return fallback;
  const rounded = Math.round(num);
  if (rounded < MIN_DAILY_URL_TARGET) return MIN_DAILY_URL_TARGET;
  if (rounded > MAX_DAILY_URL_TARGET) return MAX_DAILY_URL_TARGET;
  return rounded;
}

export function validateDailyUrlTargetInput(
  raw: unknown
): { ok: true; value: number } | { ok: false; error: string } {
  const num =
    typeof raw === 'number'
      ? raw
      : typeof raw === 'string' && raw.trim() !== ''
      ? Number(raw.trim())
      : NaN;
  if (!Number.isFinite(num) || !Number.isInteger(num)) {
    return {
      ok: false,
      error: `Daily URL count must be a whole number between ${MIN_DAILY_URL_TARGET} and ${MAX_DAILY_URL_TARGET}.`,
    };
  }
  if (num < MIN_DAILY_URL_TARGET || num > MAX_DAILY_URL_TARGET) {
    return {
      ok: false,
      error: `Daily URL count must be between ${MIN_DAILY_URL_TARGET} and ${MAX_DAILY_URL_TARGET}.`,
    };
  }
  return { ok: true, value: num };
}

export interface ShrinkBatchPlan<TPost> {
  kept: TPost[];
  removed: TPost[];
  protectedCount: number;
}

/**
 * Safely shrinks today's unique base posts to match a lowered `newTarget`.
 * Protected posts (validated on List A/B or already having a saved link) are
 * NEVER dropped. Excess unprotected posts are returned in `removed` (in original
 * order) so the caller can return them to the front of the worker's queue.
 */
export function planBatchShrinkForTarget<TPost>(
  basePosts: readonly TPost[],
  isProtected: (post: TPost) => boolean,
  newTarget: number
): ShrinkBatchPlan<TPost> {
  const target = normalizeDailyUrlTarget(newTarget);
  const protectedFlags = basePosts.map((p) => isProtected(p));
  const protectedCount = protectedFlags.filter(Boolean).length;

  if (basePosts.length <= target) {
    return {
      kept: [...basePosts],
      removed: [],
      protectedCount,
    };
  }

  let unprotectedBudget = Math.max(0, target - protectedCount);
  const kept: TPost[] = [];
  const removed: TPost[] = [];

  for (let i = 0; i < basePosts.length; i++) {
    const post = basePosts[i];
    if (protectedFlags[i]) {
      kept.push(post);
    } else if (unprotectedBudget > 0) {
      kept.push(post);
      unprotectedBudget -= 1;
    } else {
      removed.push(post);
    }
  }

  return { kept, removed, protectedCount };
}

export interface ResetDailyBatchStepLike {
  postKey: string;
  validated: boolean;
  validatedAt: string | null;
  errorNote: string | null;
  addedLink?: string | null;
  baseComment?: string;
  comment: string;
  commentMissing: boolean;
}

export interface ResetDailyBatchWorkerLike {
  validatedPostKeys: string[];
  usedPostKeys: string[];
  dailyBatches: Record<
    string,
    { completedAt: string | null; posts: ResetDailyBatchStepLike[] } | undefined
  >;
}

export interface ResetDailyBatchResult {
  found: boolean;
  totalSteps: number;
  clearedValidatedSteps: number;
  clearedLinksCount: number;
  unlockedPostKeysCount: number;
}

/**
 * Resets progress ONLY for `targetDate` inside `worker.dailyBatches`:
 * - Clears validated/validatedAt/errorNote/addedLink and restores baseComment
 * - Clears `completedAt`
 * - Keeps exact same assigned posts and already-generated HTMLs (no wasted API cost)
 * - Removes `targetDate` postKeys from `validatedPostKeys`/`usedPostKeys` ONLY if
 *   they were NOT validated on any other (past) date.
 */
export function resetWorkerDailyBatchProgress(
  worker: ResetDailyBatchWorkerLike,
  targetDate: string
): ResetDailyBatchResult {
  const batch = worker.dailyBatches?.[targetDate];
  if (!batch) {
    return {
      found: false,
      totalSteps: 0,
      clearedValidatedSteps: 0,
      clearedLinksCount: 0,
      unlockedPostKeysCount: 0,
    };
  }

  const pastValidatedKeys = new Set<string>();
  for (const [batchDate, otherBatch] of Object.entries(worker.dailyBatches || {})) {
    if (batchDate === targetDate || !otherBatch) continue;
    for (const step of otherBatch.posts || []) {
      if (step.validated && step.postKey) {
        pastValidatedKeys.add(step.postKey);
      }
    }
  }

  const todayPostKeys = new Set<string>();
  let clearedValidatedSteps = 0;
  let clearedLinksCount = 0;

  for (const step of batch.posts || []) {
    if (step.postKey) todayPostKeys.add(step.postKey);
    if (step.validated) clearedValidatedSteps += 1;
    if (step.addedLink && step.addedLink.trim()) clearedLinksCount += 1;

    step.validated = false;
    step.validatedAt = null;
    step.errorNote = null;
    step.addedLink = null;
    if (typeof step.baseComment === 'string') {
      step.comment = step.baseComment;
      step.commentMissing = step.baseComment.trim().length === 0;
    }
  }

  batch.completedAt = null;

  const prevValidatedSet = new Set(worker.validatedPostKeys || []);
  const nextValidatedSet = new Set<string>();
  for (const key of prevValidatedSet) {
    if (todayPostKeys.has(key) && !pastValidatedKeys.has(key)) {
      continue;
    }
    nextValidatedSet.add(key);
  }
  for (const key of pastValidatedKeys) {
    nextValidatedSet.add(key);
  }

  let unlockedPostKeysCount = 0;
  for (const key of prevValidatedSet) {
    if (!nextValidatedSet.has(key)) unlockedPostKeysCount += 1;
  }

  worker.validatedPostKeys = Array.from(nextValidatedSet);
  worker.usedPostKeys = [...worker.validatedPostKeys];

  return {
    found: true,
    totalSteps: (batch.posts || []).length,
    clearedValidatedSteps,
    clearedLinksCount,
    unlockedPostKeysCount,
  };
}
