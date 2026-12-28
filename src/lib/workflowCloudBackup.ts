import {
  collection,
  doc,
  getDoc,
  getDocs,
  limit,
  query,
  serverTimestamp,
  writeBatch,
  type WriteBatch,
} from 'firebase/firestore';
import { auth, db, handleFirestoreError, OperationType, testFirestoreConnection } from './firebase';
import {
  decodeWorkflowBackupFromDocs,
  encodeWorkflowBackupToDocs,
  type CloudBackupChunkDoc,
  type CloudBackupMetaDoc,
  type CloudBackupSheetDoc,
  type CloudBackupWorkerDoc,
} from './workflowCloudCodec';

const META_COLLECTION = 'workflowMeta';
const META_DOC_ID = 'current';
const WORKERS_COLLECTION = 'workflowWorkers';
const SHEETS_COLLECTION = 'workflowSheets';
const CHUNKS_SUBCOLLECTION = 'chunks';

const MAX_BATCH_OPS = 250;

export interface CloudBackupSummary {
  exists: boolean;
  savedAtIso: string | null;
  savedByEmail: string;
  workerCount: number;
  sheetCount: number;
  totalQueuedPosts: number;
  totalValidatedPosts: number;
  fingerprint: string;
}

function toIsoStringSafe(value: unknown): string | null {
  if (!value) return null;
  if (typeof value === 'object' && value !== null && 'toDate' in value && typeof (value as { toDate: () => Date }).toDate === 'function') {
    return (value as { toDate: () => Date }).toDate().toISOString();
  }
  if (typeof value === 'string') return value;
  return null;
}

async function commitBatches(ops: Array<(batch: WriteBatch) => void>): Promise<void> {
  for (let i = 0; i < ops.length; i += MAX_BATCH_OPS) {
    const batch = writeBatch(db);
    const slice = ops.slice(i, i + MAX_BATCH_OPS);
    for (const apply of slice) {
      apply(batch);
    }
    await batch.commit();
  }
}

export function isAuthorizedCloudAdminEmail(email: string | null | undefined): boolean {
  const lower = (email || '').trim().toLowerCase();
  return lower === 'fammouei@gmail.com' || lower === 'alenazysadi@gmail.com';
}

export async function getCloudBackupSummary(): Promise<CloudBackupSummary> {
  await testFirestoreConnection();
  const user = auth.currentUser;
  if (!user) {
    return {
      exists: false,
      savedAtIso: null,
      savedByEmail: '',
      workerCount: 0,
      sheetCount: 0,
      totalQueuedPosts: 0,
      totalValidatedPosts: 0,
      fingerprint: '',
    };
  }

  const path = `${META_COLLECTION}/${META_DOC_ID}`;
  try {
    const snap = await getDoc(doc(db, META_COLLECTION, META_DOC_ID));
    if (!snap.exists()) {
      return {
        exists: false,
        savedAtIso: null,
        savedByEmail: '',
        workerCount: 0,
        sheetCount: 0,
        totalQueuedPosts: 0,
        totalValidatedPosts: 0,
        fingerprint: '',
      };
    }
    const d = snap.data() as Record<string, unknown>;
    return {
      exists: true,
      savedAtIso: toIsoStringSafe(d.updatedAt),
      savedByEmail: typeof d.savedByEmail === 'string' ? d.savedByEmail : '',
      workerCount: Number(d.workerCount) || 0,
      sheetCount: Number(d.sheetCount) || 0,
      totalQueuedPosts: Number(d.totalQueuedPosts) || 0,
      totalValidatedPosts: Number(d.totalValidatedPosts) || 0,
      fingerprint: typeof d.fingerprint === 'string' ? d.fingerprint : '',
    };
  } catch (error) {
    handleFirestoreError(error, OperationType.GET, path);
  }
}

export async function saveWorkflowBackupToCloud(
  exportPayload: Record<string, unknown>
): Promise<CloudBackupSummary> {
  await testFirestoreConnection();
  const user = auth.currentUser;
  if (!user) {
    throw new Error('Please sign in with Google first to save a Cloud Backup.');
  }

  const encoded = encodeWorkflowBackupToDocs(exportPayload, user.uid, user.email || '');

  // Read existing metadata & chunk IDs so we can clean up stale removed workers/sheets/chunks
  let prevWorkerIds: string[] = [];
  let prevSheetIds: string[] = [];
  try {
    const metaSnap = await getDoc(doc(db, META_COLLECTION, META_DOC_ID));
    if (metaSnap.exists()) {
      const m = metaSnap.data() as Record<string, unknown>;
      prevWorkerIds = Array.isArray(m.workerIds) ? m.workerIds.filter((x): x is string => typeof x === 'string') : [];
      prevSheetIds = Array.isArray(m.sharedSheetIds) ? m.sharedSheetIds.filter((x): x is string => typeof x === 'string') : [];
    }
  } catch (error) {
    handleFirestoreError(error, OperationType.GET, `${META_COLLECTION}/${META_DOC_ID}`);
  }

  const nextWorkerIdSet = new Set(encoded.workers.map((w) => w.id));
  const nextSheetIdSet = new Set(encoded.sheets.map((s) => s.id));

  const ops: Array<(batch: WriteBatch) => void> = [];

  // Write worker headers & chunks (master gate requires worker header in same batch as chunk create)
  for (const w of encoded.workers) {
    const workerRef = doc(db, WORKERS_COLLECTION, w.id);
    const workerChunks = encoded.chunksByWorker[w.id] || [];

    // Fetch existing chunk IDs for this worker so we delete stale ones cleanly
    const existingChunkIds = new Set<string>();
    try {
      const chunksSnap = await getDocs(
        query(collection(db, WORKERS_COLLECTION, w.id, CHUNKS_SUBCOLLECTION), limit(500))
      );
      chunksSnap.forEach((docSnap) => existingChunkIds.add(docSnap.id));
    } catch (error) {
      handleFirestoreError(error, OperationType.LIST, `${WORKERS_COLLECTION}/${w.id}/${CHUNKS_SUBCOLLECTION}`);
    }

    ops.push((batch) => {
      batch.set(workerRef, {
        ...w,
        updatedAt: serverTimestamp(),
      });
    });

    const nextChunkIdSet = new Set<string>();
    for (const chunk of workerChunks) {
      nextChunkIdSet.add(chunk.id);
      const chunkRef = doc(db, WORKERS_COLLECTION, w.id, CHUNKS_SUBCOLLECTION, chunk.id);
      ops.push((batch) => {
        batch.set(chunkRef, {
          ...chunk,
          updatedAt: serverTimestamp(),
        });
      });
    }

    for (const staleChunkId of existingChunkIds) {
      if (!nextChunkIdSet.has(staleChunkId)) {
        const staleRef = doc(db, WORKERS_COLLECTION, w.id, CHUNKS_SUBCOLLECTION, staleChunkId);
        ops.push((batch) => {
          batch.delete(staleRef);
        });
      }
    }
  }

  // Delete chunks & headers for removed workers
  for (const oldWorkerId of prevWorkerIds) {
    if (nextWorkerIdSet.has(oldWorkerId)) continue;
    try {
      const oldChunks = await getDocs(
        query(collection(db, WORKERS_COLLECTION, oldWorkerId, CHUNKS_SUBCOLLECTION), limit(500))
      );
      oldChunks.forEach((docSnap) => {
        ops.push((batch) => {
          batch.delete(docSnap.ref);
        });
      });
    } catch (error) {
      handleFirestoreError(error, OperationType.LIST, `${WORKERS_COLLECTION}/${oldWorkerId}/${CHUNKS_SUBCOLLECTION}`);
    }
    ops.push((batch) => {
      batch.delete(doc(db, WORKERS_COLLECTION, oldWorkerId));
    });
  }

  // Write shared sheet docs & delete removed ones
  for (const sheet of encoded.sheets) {
    ops.push((batch) => {
      batch.set(doc(db, SHEETS_COLLECTION, sheet.id), {
        ...sheet,
        updatedAt: serverTimestamp(),
      });
    });
  }
  for (const oldSheetId of prevSheetIds) {
    if (nextSheetIdSet.has(oldSheetId)) continue;
    ops.push((batch) => {
      batch.delete(doc(db, SHEETS_COLLECTION, oldSheetId));
    });
  }

  // Write metadata header last
  ops.push((batch) => {
    batch.set(doc(db, META_COLLECTION, META_DOC_ID), {
      ...encoded.meta,
      updatedAt: serverTimestamp(),
    });
  });

  try {
    await commitBatches(ops);
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, `${META_COLLECTION}/${META_DOC_ID}`);
  }

  return {
    exists: true,
    savedAtIso: new Date().toISOString(),
    savedByEmail: encoded.meta.savedByEmail,
    workerCount: encoded.meta.workerCount,
    sheetCount: encoded.meta.sheetCount,
    totalQueuedPosts: encoded.meta.totalQueuedPosts,
    totalValidatedPosts: encoded.meta.totalValidatedPosts,
    fingerprint: encoded.meta.fingerprint,
  };
}

export async function restoreWorkflowBackupFromCloud(): Promise<{
  payload: Record<string, unknown>;
  summary: CloudBackupSummary;
}> {
  await testFirestoreConnection();
  const user = auth.currentUser;
  if (!user) {
    throw new Error('Please sign in with Google first to restore your Cloud Backup.');
  }

  let metaData: CloudBackupMetaDoc;
  let savedAtIso: string | null = null;
  try {
    const metaSnap = await getDoc(doc(db, META_COLLECTION, META_DOC_ID));
    if (!metaSnap.exists()) {
      throw new Error('No Cloud Backup found yet. Click Save to Cloud first.');
    }
    const raw = metaSnap.data() as Record<string, unknown>;
    savedAtIso = toIsoStringSafe(raw.updatedAt);
    metaData = raw as unknown as CloudBackupMetaDoc;
  } catch (error) {
    if (error instanceof Error && error.message.includes('No Cloud Backup found')) {
      throw error;
    }
    handleFirestoreError(error, OperationType.GET, `${META_COLLECTION}/${META_DOC_ID}`);
  }

  let workerDocs: CloudBackupWorkerDoc[] = [];
  try {
    const snap = await getDocs(query(collection(db, WORKERS_COLLECTION), limit(100)));
    workerDocs = snap.docs.map((d) => d.data() as CloudBackupWorkerDoc);
  } catch (error) {
    handleFirestoreError(error, OperationType.LIST, WORKERS_COLLECTION);
  }

  const chunksByWorker: Record<string, CloudBackupChunkDoc[]> = {};
  for (const w of workerDocs) {
    try {
      const snap = await getDocs(
        query(collection(db, WORKERS_COLLECTION, w.id, CHUNKS_SUBCOLLECTION), limit(500))
      );
      chunksByWorker[w.id] = snap.docs.map((d) => d.data() as CloudBackupChunkDoc);
    } catch (error) {
      handleFirestoreError(error, OperationType.LIST, `${WORKERS_COLLECTION}/${w.id}/${CHUNKS_SUBCOLLECTION}`);
    }
  }

  let sheetDocs: CloudBackupSheetDoc[] = [];
  try {
    const snap = await getDocs(query(collection(db, SHEETS_COLLECTION), limit(100)));
    sheetDocs = snap.docs.map((d) => d.data() as CloudBackupSheetDoc);
  } catch (error) {
    handleFirestoreError(error, OperationType.LIST, SHEETS_COLLECTION);
  }

  const payload = decodeWorkflowBackupFromDocs(metaData, workerDocs, chunksByWorker, sheetDocs);
  return {
    payload,
    summary: {
      exists: true,
      savedAtIso,
      savedByEmail: metaData.savedByEmail || '',
      workerCount: workerDocs.length,
      sheetCount: sheetDocs.length,
      totalQueuedPosts: metaData.totalQueuedPosts || 0,
      totalValidatedPosts: metaData.totalValidatedPosts || 0,
      fingerprint: metaData.fingerprint || '',
    },
  };
}
