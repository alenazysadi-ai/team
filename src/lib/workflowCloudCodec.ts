export type CloudChunkKind = 'queuedPosts' | 'dailyPosts' | 'validatedKeys' | 'usedKeys' | 'assetGroups';

export interface CloudBackupMetaDoc {
  id: string;
  version: number;
  timezone: string;
  publicBaseUrl: string;
  backupSheetUrl: string;
  workerCount: number;
  sheetCount: number;
  totalQueuedPosts: number;
  totalValidatedPosts: number;
  fingerprint: string;
  savedByEmail: string;
  workerIds: string[];
  sharedSheetIds: string[];
  removedDefaultWorkerIds: string[];
  updatedBy: string;
}

export interface CloudBackupWorkerDoc {
  id: string;
  accessToken: string;
  name: string;
  active: boolean;
  dailyUrlTarget: number;
  sheetUrl: string;
  createdAt: string;
  lastSyncAt: string;
  lastSyncError: string;
  sheetTotalPosts: number;
  remainingFreshPosts: number;
  duplicateRowsSkipped: number;
  chunkCount: number;
  updatedBy: string;
}

export interface CloudBackupChunkDoc {
  id: string;
  workerId: string;
  kind: CloudChunkKind;
  chunkIndex: number;
  batchDate: string;
  batchDayNumber: number;
  batchUniquePostCount: number;
  batchCarriedOverCount: number;
  batchCreatedAt: string;
  batchCompletedAt: string;
  items: Array<Record<string, unknown> | string>;
  updatedBy: string;
}

export interface CloudBackupSheetDoc {
  id: string;
  name: string;
  sheetUrl: string;
  spreadsheetId: string;
  gid: string;
  totalPosts: number;
  duplicateIdsSkipped: number;
  revision: number;
  replacedCount: number;
  createdAt: string;
  distribution: Record<string, { workerName: string; assignedCount: number }>;
  updatedBy: string;
}

export interface EncodedCloudBackup {
  meta: CloudBackupMetaDoc;
  workers: CloudBackupWorkerDoc[];
  chunksByWorker: Record<string, CloudBackupChunkDoc[]>;
  sheets: CloudBackupSheetDoc[];
}

export interface StoreFreshnessInput {
  sharedSheets: Array<unknown>;
  workers: Array<{
    usedPostCount?: number;
    today?: { validated?: number };
    lastSyncStats?: { remainingFreshPosts?: number };
  }>;
}

const VALID_ID_RE = /^[a-zA-Z0-9_-]{1,128}$/;
const VALID_DATE_RE = /^[0-9]{4}-[0-9]{2}-[0-9]{2}$/;
const MAX_CHUNK_BYTES = 350_000;
const MAX_POST_ITEMS_PER_CHUNK = 25;
const MAX_KEY_ITEMS_PER_CHUNK = 180;

function sanitizeString(value: unknown, maxLen: number): string {
  if (typeof value !== 'string') return '';
  return value.length > maxLen ? value.slice(0, maxLen) : value;
}

function sanitizeNumber(value: unknown, min: number, max: number, fallback = 0): number {
  const n = Number(value);
  if (!Number.isFinite(n)) return fallback;
  return Math.max(min, Math.min(max, n));
}

function sanitizeId(raw: unknown, fallback = 'item'): string {
  const str = typeof raw === 'string' ? raw.trim() : '';
  if (VALID_ID_RE.test(str)) return str;
  const cleaned = str.replace(/[^a-zA-Z0-9_-]+/g, '_').replace(/^_+|_+$/g, '').slice(0, 120);
  return cleaned && VALID_ID_RE.test(cleaned) ? cleaned : fallback;
}

function estimateBytes(value: unknown): number {
  try {
    return JSON.stringify(value).length;
  } catch {
    return 1000;
  }
}

/**
 * Splits items into bounded native arrays respecting both item count and byte limit
 * so every Firestore document stays far below the 1 MiB document ceiling.
 */
function chunkItems<T>(
  items: T[],
  maxItems: number,
  maxBytes: number = MAX_CHUNK_BYTES
): T[][] {
  if (items.length === 0) return [];
  const chunks: T[][] = [];
  let current: T[] = [];
  let currentBytes = 0;

  for (const item of items) {
    const itemBytes = estimateBytes(item);
    const wouldExceedCount = current.length >= maxItems;
    const wouldExceedBytes = current.length > 0 && currentBytes + itemBytes > maxBytes;
    if (wouldExceedCount || wouldExceedBytes) {
      chunks.push(current);
      current = [];
      currentBytes = 0;
    }
    current.push(item);
    currentBytes += itemBytes;
  }

  if (current.length > 0) {
    chunks.push(current);
  }
  return chunks;
}

function sanitizeQueuedPost(raw: unknown): Record<string, unknown> | null {
  if (!raw || typeof raw !== 'object') return null;
  const p = raw as Record<string, unknown>;
  const postKey = sanitizeString(p.postKey, 256);
  if (!postKey) return null;
  return {
    sourceSheetId: sanitizeString(p.sourceSheetId, 128),
    sourceRowNumber: sanitizeNumber(p.sourceRowNumber, 0, 500000, 0),
    postKey,
    postId: sanitizeString(p.postId, 128),
    imageRaw: sanitizeString(p.imageRaw, 2048),
    driveFileId: sanitizeString(p.driveFileId, 128),
    comment: sanitizeString(p.comment, 12000),
    commentMissing: Boolean(p.commentMissing),
    sourceTitle: sanitizeString(p.sourceTitle, 500),
    sourceStory: sanitizeString(p.sourceStory, 60000),
    addedAt: sanitizeString(p.addedAt, 64),
  };
}

function sanitizeDailyPost(raw: unknown): Record<string, unknown> | null {
  if (!raw || typeof raw !== 'object') return null;
  const p = raw as Record<string, unknown>;
  const stepKey = sanitizeString(p.stepKey, 256);
  const postKey = sanitizeString(p.postKey, 256);
  if (!stepKey && !postKey) return null;

  // NOTE: Intentionally omit generatedHtml and generatedArticle so backups remain
  // compact, well under Firestore quotas, and never exceed the 1 MiB document limit.
  return {
    slot: sanitizeNumber(p.slot, 1, 500, 1),
    list: p.list === 'B' ? 'B' : 'A',
    listLabel: sanitizeString(p.listLabel, 64),
    originalIndex: sanitizeNumber(p.originalIndex, 1, 500, 1),
    postId: sanitizeString(p.postId, 128),
    postKey,
    stepKey,
    sourceSheetId: sanitizeString(p.sourceSheetId, 128) || null,
    sourceRowNumber:
      typeof p.sourceRowNumber === 'number' && Number.isFinite(p.sourceRowNumber)
        ? sanitizeNumber(p.sourceRowNumber, 0, 500000, 0)
        : null,
    carriedOverFromDate: sanitizeString(p.carriedOverFromDate, 10) || null,
    imageRaw: sanitizeString(p.imageRaw, 2048),
    driveFileId: sanitizeString(p.driveFileId, 128),
    comment: sanitizeString(p.comment, 12000),
    baseComment: sanitizeString(p.baseComment ?? p.comment, 12000),
    commentMissing: Boolean(p.commentMissing),
    validated: Boolean(p.validated),
    validatedAt: sanitizeString(p.validatedAt, 64) || null,
    errorNote: sanitizeString(p.errorNote, 1000) || null,
    addedLink: sanitizeString(p.addedLink, 2048) || null,
    _sourceTitle: sanitizeString(p._sourceTitle, 500),
    _sourceStory: sanitizeString(p._sourceStory, 60000),
  };
}

/**
 * Returns true when the server store looks freshly initialized after a container
 * rebuild/republish (no sheets, no queued posts, no validated history).
 * Used to protect good cloud backups from being silently overwritten by an empty store.
 */
export function isFreshEmptyStore(input: StoreFreshnessInput): boolean {
  if ((input.sharedSheets || []).length > 0) return false;
  for (const w of input.workers || []) {
    if ((w.usedPostCount || 0) > 0) return false;
    if ((w.today?.validated || 0) > 0) return false;
    if ((w.lastSyncStats?.remainingFreshPosts || 0) > 0) return false;
  }
  return true;
}

/**
 * Deterministic lightweight fingerprint ignoring volatile timestamps and ephemeral HTML
 * so auto-backup skips no-op writes and saves Firestore write quota.
 */
export function computeBackupFingerprint(exportPayload: Record<string, unknown>): string {
  const workersObj =
    exportPayload.workers && typeof exportPayload.workers === 'object'
      ? (exportPayload.workers as Record<string, Record<string, unknown>>)
      : {};
  const sheetsArr = Array.isArray(exportPayload.sharedSheets) ? exportPayload.sharedSheets : [];
  const workerKeys = Object.keys(workersObj).sort();

  const parts: string[] = [
    String(exportPayload.timezone || ''),
    String(exportPayload.publicBaseUrl || ''),
    String(exportPayload.backupSheetUrl || ''),
    `sheets:${sheetsArr.length}`,
    ...sheetsArr
      .map((s) => {
        const rec = (s || {}) as Record<string, unknown>;
        return `${String(rec.id || '')}:${String(rec.revision || 0)}:${String(rec.totalPosts || 0)}:${String(rec.sheetUrl || '')}`;
      })
      .sort(),
    ...((Array.isArray(exportPayload.removedDefaultWorkerIds)
      ? exportPayload.removedDefaultWorkerIds.map(String).sort()
      : []) as string[]).map((id) => `rm:${id}`),
  ];

  for (const id of workerKeys) {
    const w = workersObj[id] || {};
    const queued = Array.isArray(w.queuedPosts) ? w.queuedPosts : [];
    const validated = Array.isArray(w.validatedPostKeys) ? w.validatedPostKeys : [];
    const batches =
      w.dailyBatches && typeof w.dailyBatches === 'object'
        ? (w.dailyBatches as Record<string, Record<string, unknown>>)
        : {};
    const batchDates = Object.keys(batches).sort();
    let totalValidatedSlots = 0;
    let totalLinks = 0;
    let totalErrors = 0;
    for (const d of batchDates) {
      const posts = Array.isArray(batches[d]?.posts) ? (batches[d].posts as Record<string, unknown>[]) : [];
      for (const p of posts) {
        if (p?.validated) totalValidatedSlots++;
        if (p?.addedLink) totalLinks++;
        if (p?.errorNote) totalErrors++;
      }
    }
    const assetGroupsArr = Array.isArray(w.assetGroups) ? w.assetGroups : [];
    const totalPages = assetGroupsArr.reduce((acc, g) => {
      const rec = g && typeof g === 'object' ? (g as Record<string, unknown>) : {};
      return acc + (Array.isArray(rec.pages) ? rec.pages.length : 0);
    }, 0);
    parts.push(
      `w:${id}|${String(w.name || '')}|${w.active === false ? 0 : 1}|${String(w.dailyUrlTarget ?? 20)}|${String(w.accessToken || '').slice(0, 8)}|${String(w.sheetUrl || '')}|q:${queued.length}|v:${validated.length}|b:${batchDates.length}|vs:${totalValidatedSlots}|l:${totalLinks}|e:${totalErrors}|ag:${assetGroupsArr.length}:${totalPages}`
    );
  }

  // Fast FNV-1a 32-bit hash -> compact deterministic string
  const raw = parts.join('\n');
  let hash = 0x811c9dc5;
  for (let i = 0; i < raw.length; i++) {
    hash ^= raw.charCodeAt(i);
    hash = Math.imul(hash, 0x01000193);
  }
  return `v1_${(hash >>> 0).toString(16).padStart(8, '0')}_${workerKeys.length}_${sheetsArr.length}`;
}

export function encodeWorkflowBackupToDocs(
  exportPayload: Record<string, unknown>,
  uid: string,
  savedByEmail: string
): EncodedCloudBackup {
  const safeUid = sanitizeId(uid, 'admin');
  const workersObj =
    exportPayload.workers && typeof exportPayload.workers === 'object'
      ? (exportPayload.workers as Record<string, Record<string, unknown>>)
      : {};
  const rawSheets = Array.isArray(exportPayload.sharedSheets) ? exportPayload.sharedSheets : [];

  const workers: CloudBackupWorkerDoc[] = [];
  const chunksByWorker: Record<string, CloudBackupChunkDoc[]> = {};
  let totalQueuedPosts = 0;
  let totalValidatedPosts = 0;

  const sortedWorkerIds = Object.keys(workersObj)
    .filter((id) => VALID_ID_RE.test(id))
    .sort()
    .slice(0, 100);

  for (const workerId of sortedWorkerIds) {
    const w = workersObj[workerId];
    if (!w || typeof w !== 'object') continue;
    const workerChunks: CloudBackupChunkDoc[] = [];

    // 1. Queued posts
    const rawQueued = Array.isArray(w.queuedPosts) ? w.queuedPosts : [];
    const cleanQueued = rawQueued
      .map(sanitizeQueuedPost)
      .filter((x): x is Record<string, unknown> => x !== null);
    totalQueuedPosts += cleanQueued.length;
    const queuedGroups = chunkItems(cleanQueued, MAX_POST_ITEMS_PER_CHUNK);
    queuedGroups.forEach((items, idx) => {
      workerChunks.push({
        id: `q_${idx}`,
        workerId,
        kind: 'queuedPosts',
        chunkIndex: idx,
        batchDate: '',
        batchDayNumber: 0,
        batchUniquePostCount: 0,
        batchCarriedOverCount: 0,
        batchCreatedAt: '',
        batchCompletedAt: '',
        items,
        updatedBy: safeUid,
      });
    });

    // 2. Validated & Used post keys
    const validatedKeys = Array.isArray(w.validatedPostKeys)
      ? Array.from(new Set(w.validatedPostKeys.filter((k): k is string => typeof k === 'string' && k.length > 0 && k.length <= 256)))
      : [];
    totalValidatedPosts += validatedKeys.length;
    chunkItems(validatedKeys, MAX_KEY_ITEMS_PER_CHUNK).forEach((items, idx) => {
      workerChunks.push({
        id: `vk_${idx}`,
        workerId,
        kind: 'validatedKeys',
        chunkIndex: idx,
        batchDate: '',
        batchDayNumber: 0,
        batchUniquePostCount: 0,
        batchCarriedOverCount: 0,
        batchCreatedAt: '',
        batchCompletedAt: '',
        items,
        updatedBy: safeUid,
      });
    });

    const usedKeys = Array.isArray(w.usedPostKeys)
      ? Array.from(new Set(w.usedPostKeys.filter((k): k is string => typeof k === 'string' && k.length > 0 && k.length <= 256)))
      : [...validatedKeys];
    chunkItems(usedKeys, MAX_KEY_ITEMS_PER_CHUNK).forEach((items, idx) => {
      workerChunks.push({
        id: `uk_${idx}`,
        workerId,
        kind: 'usedKeys',
        chunkIndex: idx,
        batchDate: '',
        batchDayNumber: 0,
        batchUniquePostCount: 0,
        batchCarriedOverCount: 0,
        batchCreatedAt: '',
        batchCompletedAt: '',
        items,
        updatedBy: safeUid,
      });
    });

    // 3. Daily batches (HTML/article stripped to keep backup compact & fast)
    const rawBatches =
      w.dailyBatches && typeof w.dailyBatches === 'object'
        ? (w.dailyBatches as Record<string, Record<string, unknown>>)
        : {};
    for (const dateKey of Object.keys(rawBatches).sort()) {
      if (!VALID_DATE_RE.test(dateKey)) continue;
      const batch = rawBatches[dateKey];
      if (!batch || typeof batch !== 'object') continue;
      const rawPosts = Array.isArray(batch.posts) ? batch.posts : [];
      const cleanPosts = rawPosts
        .map(sanitizeDailyPost)
        .filter((x): x is Record<string, unknown> => x !== null);
      const postGroups = chunkItems(cleanPosts, MAX_POST_ITEMS_PER_CHUNK);
      const safeDateId = dateKey.replace(/-/g, '');
      const baseMeta = {
        batchDate: dateKey,
        batchDayNumber: sanitizeNumber(batch.dayNumber, 0, 100000, 0),
        batchUniquePostCount: sanitizeNumber(batch.uniquePostCount, 0, 1000, 0),
        batchCarriedOverCount: sanitizeNumber(batch.carriedOverCount, 0, 1000, 0),
        batchCreatedAt: sanitizeString(batch.createdAt, 64),
        batchCompletedAt: sanitizeString(batch.completedAt, 64),
      };
      if (postGroups.length === 0) {
        workerChunks.push({
          id: `d_${safeDateId}_0`,
          workerId,
          kind: 'dailyPosts',
          chunkIndex: 0,
          ...baseMeta,
          items: [],
          updatedBy: safeUid,
        });
      } else {
        postGroups.forEach((items, idx) => {
          workerChunks.push({
            id: `d_${safeDateId}_${idx}`,
            workerId,
            kind: 'dailyPosts',
            chunkIndex: idx,
            ...baseMeta,
            items,
            updatedBy: safeUid,
          });
        });
      }
    }

    // 4. Worker personal Groups & Pages (assetGroups)
    const rawAssetGroups = Array.isArray(w.assetGroups) ? w.assetGroups : [];
    const cleanAssetGroups = rawAssetGroups
      .filter((g): g is Record<string, unknown> => Boolean(g && typeof g === 'object'))
      .map((g) => ({
        id: sanitizeString(g.id, 80),
        name: sanitizeString(g.name, 120),
        url: sanitizeString(g.url, 1000),
        createdAt: sanitizeString(g.createdAt, 64),
        pages: Array.isArray(g.pages)
          ? g.pages
              .filter((p): p is Record<string, unknown> => Boolean(p && typeof p === 'object'))
              .map((p) => ({
                id: sanitizeString(p.id, 80),
                name: sanitizeString(p.name, 120),
                url: sanitizeString(p.url, 1000),
                createdAt: sanitizeString(p.createdAt, 64),
              }))
          : [],
      }));
    if (cleanAssetGroups.length > 0) {
      chunkItems(cleanAssetGroups, MAX_POST_ITEMS_PER_CHUNK).forEach((items, idx) => {
        workerChunks.push({
          id: `ag_${idx}`,
          workerId,
          kind: 'assetGroups',
          chunkIndex: idx,
          batchDate: '',
          batchDayNumber: 0,
          batchUniquePostCount: 0,
          batchCarriedOverCount: 0,
          batchCreatedAt: '',
          batchCompletedAt: '',
          items,
          updatedBy: safeUid,
        });
      });
    }

    const stats =
      w.lastSyncStats && typeof w.lastSyncStats === 'object'
        ? (w.lastSyncStats as Record<string, unknown>)
        : {};

    workers.push({
      id: workerId,
      accessToken: sanitizeString(w.accessToken, 128),
      name: sanitizeString(w.name, 120) || workerId,
      active: typeof w.active === 'boolean' ? w.active : true,
      dailyUrlTarget: sanitizeNumber(w.dailyUrlTarget, 1, 100, 20),
      sheetUrl: sanitizeString(w.sheetUrl, 1000),
      createdAt: sanitizeString(w.createdAt, 64),
      lastSyncAt: sanitizeString(w.lastSyncAt, 64),
      lastSyncError: sanitizeString(w.lastSyncError, 1000),
      sheetTotalPosts: sanitizeNumber(stats.sheetTotalPosts, 0, 500000, 0),
      remainingFreshPosts: sanitizeNumber(stats.remainingFreshPosts, 0, 500000, 0),
      duplicateRowsSkipped: sanitizeNumber(stats.duplicateRowsSkipped, 0, 500000, 0),
      chunkCount: workerChunks.length,
      updatedBy: safeUid,
    });
    chunksByWorker[workerId] = workerChunks;
  }

  const sheets: CloudBackupSheetDoc[] = [];
  for (const rawSheet of rawSheets.slice(0, 100)) {
    if (!rawSheet || typeof rawSheet !== 'object') continue;
    const s = rawSheet as Record<string, unknown>;
    const sheetId = sanitizeString(s.id, 128);
    if (!VALID_ID_RE.test(sheetId)) continue;
    const cleanDist: Record<string, { workerName: string; assignedCount: number }> = {};
    if (s.distribution && typeof s.distribution === 'object') {
      for (const [k, v] of Object.entries(s.distribution as Record<string, unknown>)) {
        if (!v || typeof v !== 'object') continue;
        const entry = v as Record<string, unknown>;
        cleanDist[sanitizeString(k, 128)] = {
          workerName: sanitizeString(entry.workerName, 120),
          assignedCount: sanitizeNumber(entry.assignedCount, 0, 500000, 0),
        };
      }
    }
    sheets.push({
      id: sheetId,
      name: sanitizeString(s.name, 200) || sheetId,
      sheetUrl: sanitizeString(s.sheetUrl, 1000),
      spreadsheetId: sanitizeString(s.spreadsheetId, 256),
      gid: sanitizeString(s.gid, 64) || '0',
      totalPosts: sanitizeNumber(s.totalPosts, 0, 500000, 0),
      duplicateIdsSkipped: sanitizeNumber(s.duplicateIdsSkipped, 0, 500000, 0),
      revision: sanitizeNumber(s.revision, 0, 100000, 1),
      replacedCount: sanitizeNumber(s.replacedCount, 0, 100000, 0),
      createdAt: sanitizeString(s.createdAt, 64),
      distribution: cleanDist,
      updatedBy: safeUid,
    });
  }

  const removedDefaultWorkerIds = Array.isArray(exportPayload.removedDefaultWorkerIds)
    ? Array.from(
        new Set(
          exportPayload.removedDefaultWorkerIds.filter(
            (id): id is string => typeof id === 'string' && VALID_ID_RE.test(id)
          )
        )
      ).slice(0, 100)
    : [];

  const meta: CloudBackupMetaDoc = {
    id: 'current',
    version: sanitizeNumber(exportPayload.version, 1, 100, 4),
    timezone: sanitizeString(exportPayload.timezone, 64) || 'Africa/Casablanca',
    publicBaseUrl: sanitizeString(exportPayload.publicBaseUrl, 512),
    backupSheetUrl: sanitizeString(exportPayload.backupSheetUrl, 1000),
    workerCount: workers.length,
    sheetCount: sheets.length,
    totalQueuedPosts,
    totalValidatedPosts,
    fingerprint: computeBackupFingerprint(exportPayload),
    savedByEmail: sanitizeString(savedByEmail, 254),
    workerIds: workers.map((w) => w.id),
    sharedSheetIds: sheets.map((s) => s.id),
    removedDefaultWorkerIds,
    updatedBy: safeUid,
  };

  return { meta, workers, chunksByWorker, sheets };
}

export function decodeWorkflowBackupFromDocs(
  meta: CloudBackupMetaDoc,
  workerDocs: CloudBackupWorkerDoc[],
  chunksByWorker: Record<string, CloudBackupChunkDoc[]>,
  sheetDocs: CloudBackupSheetDoc[]
): Record<string, unknown> {
  const workers: Record<string, unknown> = {};

  for (const w of workerDocs) {
    const chunks = (chunksByWorker[w.id] || []).slice();
    const queuedPosts: unknown[] = [];
    const validatedPostKeys: string[] = [];
    const usedPostKeys: string[] = [];
    const dailyGroups = new Map<
      string,
      { meta: CloudBackupChunkDoc; chunks: CloudBackupChunkDoc[] }
    >();

    for (const c of chunks) {
      if (c.kind === 'queuedPosts') {
        queuedPosts.push(...c.items);
      } else if (c.kind === 'validatedKeys') {
        for (const k of c.items) {
          if (typeof k === 'string') validatedPostKeys.push(k);
        }
      } else if (c.kind === 'usedKeys') {
        for (const k of c.items) {
          if (typeof k === 'string') usedPostKeys.push(k);
        }
      } else if (c.kind === 'dailyPosts' && c.batchDate) {
        const existing = dailyGroups.get(c.batchDate);
        if (existing) {
          existing.chunks.push(c);
        } else {
          dailyGroups.set(c.batchDate, { meta: c, chunks: [c] });
        }
      }
    }

    // Re-order queued post chunks cleanly
    const orderedQueuedChunks = chunks
      .filter((c) => c.kind === 'queuedPosts')
      .sort((a, b) => a.chunkIndex - b.chunkIndex);
    queuedPosts.length = 0;
    for (const c of orderedQueuedChunks) {
      queuedPosts.push(...c.items);
    }

    const dailyBatches: Record<string, unknown> = {};
    for (const [dateKey, group] of dailyGroups.entries()) {
      const posts: unknown[] = [];
      group.chunks
        .sort((a, b) => a.chunkIndex - b.chunkIndex)
        .forEach((c) => posts.push(...c.items));
      dailyBatches[dateKey] = {
        date: dateKey,
        dayNumber: group.meta.batchDayNumber || 1,
        uniquePostCount: group.meta.batchUniquePostCount || Math.ceil(posts.length / 2),
        carriedOverCount: group.meta.batchCarriedOverCount || 0,
        createdAt: group.meta.batchCreatedAt || new Date().toISOString(),
        completedAt: group.meta.batchCompletedAt || null,
        posts,
      };
    }

    const orderedAssetGroups: unknown[] = [];
    chunks
      .filter((c) => c.kind === 'assetGroups')
      .sort((a, b) => a.chunkIndex - b.chunkIndex)
      .forEach((c) => orderedAssetGroups.push(...c.items));

    workers[w.id] = {
      id: w.id,
      accessToken: w.accessToken,
      name: w.name,
      active: w.active,
      dailyUrlTarget: w.dailyUrlTarget,
      sheetUrl: w.sheetUrl,
      createdAt: w.createdAt || new Date().toISOString(),
      updatedAt: new Date().toISOString(),
      queuedPosts,
      validatedPostKeys: Array.from(new Set(validatedPostKeys)),
      usedPostKeys:
        usedPostKeys.length > 0
          ? Array.from(new Set(usedPostKeys))
          : Array.from(new Set(validatedPostKeys)),
      dailyBatches,
      assetGroups: orderedAssetGroups,
      lastSyncAt: w.lastSyncAt || null,
      lastSyncError: w.lastSyncError || null,
      lastSyncStats: {
        sheetTotalPosts: w.sheetTotalPosts || 0,
        remainingFreshPosts: w.remainingFreshPosts || 0,
        duplicateRowsSkipped: w.duplicateRowsSkipped || 0,
      },
    };
  }

  const sharedSheets = sheetDocs.map((s) => ({
    id: s.id,
    name: s.name,
    sheetUrl: s.sheetUrl,
    spreadsheetId: s.spreadsheetId,
    gid: s.gid,
    totalPosts: s.totalPosts,
    duplicateIdsSkipped: s.duplicateIdsSkipped,
    revision: s.revision,
    replacedCount: s.replacedCount,
    createdAt: s.createdAt || new Date().toISOString(),
    updatedAt: new Date().toISOString(),
    distribution: s.distribution || {},
  }));

  return {
    version: meta.version || 4,
    timezone: meta.timezone || 'Africa/Casablanca',
    publicBaseUrl: meta.publicBaseUrl || '',
    backupSheetUrl: meta.backupSheetUrl || '',
    sharedSheets,
    workers,
    removedDefaultWorkerIds: meta.removedDefaultWorkerIds || [],
  };
}
