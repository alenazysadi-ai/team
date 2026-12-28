export interface DefaultWorkerDefinition {
  id: string;
  name: string;
}

export const DEFAULT_WORKERS: readonly DefaultWorkerDefinition[] = [
  { id: 'wrk_soukaina_etsy', name: 'SOUKAINA Etsy' },
  { id: 'wrk_wiam', name: 'WIAM' },
  { id: 'wrk_fati', name: 'FATI' },
  { id: 'wrk_soukaina_khti', name: 'SOUKAINA KHTI' },
] as const;

const DEFAULT_WORKER_ID_SET = new Set(DEFAULT_WORKERS.map((w) => w.id));

export function isDefaultWorkerId(workerId: string): boolean {
  return DEFAULT_WORKER_ID_SET.has(workerId);
}

export function normalizeWorkerName(name: string): string {
  return name.trim().toLowerCase().replace(/\s+/g, ' ');
}

export interface DefaultWorkerSeedRecord {
  id: string;
  accessToken: string;
  name: string;
  active: boolean;
  sheetUrl: string;
  createdAt: string;
  updatedAt: string;
  queuedPosts: never[];
  validatedPostKeys: string[];
  usedPostKeys: string[];
  dailyBatches: Record<string, never>;
  lastSyncAt: null;
  lastSyncError: null;
  lastSyncStats: {
    sheetTotalPosts: number;
    remainingFreshPosts: number;
    duplicateRowsSkipped: number;
  };
}

export function ensureDefaultWorkers<T extends { id: string; name: string }>(
  workers: Record<string, T>,
  options: {
    removedDefaultWorkerIds?: string[];
    generateAccessToken: () => string;
    now?: string;
  }
): { changed: boolean; addedIds: string[] } {
  const removed = new Set(
    Array.isArray(options.removedDefaultWorkerIds) ? options.removedDefaultWorkerIds : []
  );
  const existingNames = new Set(
    Object.values(workers).map((w) => normalizeWorkerName(w.name || ''))
  );
  const now = options.now || new Date().toISOString();
  const addedIds: string[] = [];

  for (const def of DEFAULT_WORKERS) {
    if (removed.has(def.id)) continue;
    if (workers[def.id]) continue;
    const normName = normalizeWorkerName(def.name);
    if (existingNames.has(normName)) continue;

    const record: DefaultWorkerSeedRecord = {
      id: def.id,
      accessToken: options.generateAccessToken(),
      name: def.name,
      active: true,
      sheetUrl: '',
      createdAt: now,
      updatedAt: now,
      queuedPosts: [],
      validatedPostKeys: [],
      usedPostKeys: [],
      dailyBatches: {},
      lastSyncAt: null,
      lastSyncError: null,
      lastSyncStats: {
        sheetTotalPosts: 0,
        remainingFreshPosts: 0,
        duplicateRowsSkipped: 0,
      },
    };

    workers[def.id] = record as unknown as T;
    existingNames.add(normName);
    addedIds.push(def.id);
  }

  return {
    changed: addedIds.length > 0,
    addedIds,
  };
}
