export interface WorkerSavedPage {
  id: string;
  name: string;
  url: string;
  createdAt: string;
}

export interface WorkerSavedGroup {
  id: string;
  name: string;
  url: string;
  createdAt: string;
  pages: WorkerSavedPage[];
}

export const MAX_ASSET_GROUPS_PER_WORKER = 200;
export const MAX_ASSET_PAGES_PER_GROUP = 200;
export const MAX_ASSET_NAME_LENGTH = 120;
export const MAX_ASSET_URL_LENGTH = 1000;

const VALID_ID_RE = /^[a-zA-Z0-9_-]{1,80}$/;

export function normalizeAssetUrl(raw: string): string | null {
  const trimmed = (raw || '').trim();
  if (!trimmed || trimmed.length > MAX_ASSET_URL_LENGTH || /\s/.test(trimmed)) {
    return null;
  }
  const withScheme = /^https?:\/\//i.test(trimmed)
    ? trimmed
    : /^[a-z][a-z0-9+.-]*:/i.test(trimmed)
      ? ''
      : `https://${trimmed}`;
  if (!withScheme) return null;
  try {
    const parsed = new URL(withScheme);
    if (parsed.protocol !== 'https:' && parsed.protocol !== 'http:') {
      return null;
    }
    if (!parsed.hostname || !parsed.hostname.includes('.')) {
      return null;
    }
    const finalUrl = parsed.toString();
    return finalUrl.length <= MAX_ASSET_URL_LENGTH ? finalUrl : null;
  } catch {
    return null;
  }
}

export function validateAssetEntry(
  rawName: string,
  rawUrl: string
): { ok: true; name: string; url: string } | { ok: false; error: string } {
  const name = (rawName || '').trim().slice(0, MAX_ASSET_NAME_LENGTH);
  if (!name) {
    return { ok: false, error: 'Please enter a name.' };
  }
  const url = normalizeAssetUrl(rawUrl);
  if (!url) {
    return { ok: false, error: 'Please enter a valid link (e.g. https://facebook.com/...).' };
  }
  return { ok: true, name, url };
}

function cleanId(raw: unknown, prefix: string, idx: number): string {
  if (typeof raw === 'string' && VALID_ID_RE.test(raw.trim())) {
    return raw.trim();
  }
  return `${prefix}_${idx}_${Math.random().toString(36).slice(2, 6)}`;
}

export function sanitizeWorkerGroups(raw: unknown): WorkerSavedGroup[] {
  if (!Array.isArray(raw)) return [];
  const seenGroupIds = new Set<string>();
  const result: WorkerSavedGroup[] = [];

  for (let i = 0; i < raw.length && result.length < MAX_ASSET_GROUPS_PER_WORKER; i++) {
    const entry = raw[i];
    if (!entry || typeof entry !== 'object') continue;
    const g = entry as Record<string, unknown>;
    const name = typeof g.name === 'string' ? g.name.trim().slice(0, MAX_ASSET_NAME_LENGTH) : '';
    const url = typeof g.url === 'string' ? normalizeAssetUrl(g.url) : null;
    if (!name || !url) continue;

    let id = cleanId(g.id, 'grp', i);
    while (seenGroupIds.has(id)) {
      id = `${id}_${result.length}`;
    }
    seenGroupIds.add(id);

    const rawPages = Array.isArray(g.pages) ? g.pages : [];
    const seenPageIds = new Set<string>();
    const pages: WorkerSavedPage[] = [];
    for (let j = 0; j < rawPages.length && pages.length < MAX_ASSET_PAGES_PER_GROUP; j++) {
      const pe = rawPages[j];
      if (!pe || typeof pe !== 'object') continue;
      const p = pe as Record<string, unknown>;
      const pName = typeof p.name === 'string' ? p.name.trim().slice(0, MAX_ASSET_NAME_LENGTH) : '';
      const pUrl = typeof p.url === 'string' ? normalizeAssetUrl(p.url) : null;
      if (!pName || !pUrl) continue;

      let pid = cleanId(p.id, 'pg', j);
      while (seenPageIds.has(pid)) {
        pid = `${pid}_${pages.length}`;
      }
      seenPageIds.add(pid);

      pages.push({
        id: pid,
        name: pName,
        url: pUrl,
        createdAt:
          typeof p.createdAt === 'string' && p.createdAt.length <= 64
            ? p.createdAt
            : new Date().toISOString(),
      });
    }

    result.push({
      id,
      name,
      url,
      createdAt:
        typeof g.createdAt === 'string' && g.createdAt.length <= 64
          ? g.createdAt
          : new Date().toISOString(),
      pages,
    });
  }

  return result;
}

export function createAssetId(prefix: 'grp' | 'pg'): string {
  return `${prefix}_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 7)}`;
}

export function addGroupToList(
  groups: WorkerSavedGroup[],
  name: string,
  url: string,
  id: string = createAssetId('grp'),
  nowIso: string = new Date().toISOString()
): WorkerSavedGroup[] {
  return [...groups, { id, name, url, createdAt: nowIso, pages: [] }];
}

export function updateGroupInList(
  groups: WorkerSavedGroup[],
  groupId: string,
  name: string,
  url: string
): WorkerSavedGroup[] {
  return groups.map((g) => (g.id === groupId ? { ...g, name, url } : g));
}

export function deleteGroupFromList(
  groups: WorkerSavedGroup[],
  groupId: string
): WorkerSavedGroup[] {
  return groups.filter((g) => g.id !== groupId);
}

export function addPageToGroup(
  groups: WorkerSavedGroup[],
  groupId: string,
  name: string,
  url: string,
  id: string = createAssetId('pg'),
  nowIso: string = new Date().toISOString()
): WorkerSavedGroup[] {
  return groups.map((g) =>
    g.id === groupId
      ? { ...g, pages: [...g.pages, { id, name, url, createdAt: nowIso }] }
      : g
  );
}

export function updatePageInGroup(
  groups: WorkerSavedGroup[],
  groupId: string,
  pageId: string,
  name: string,
  url: string
): WorkerSavedGroup[] {
  return groups.map((g) =>
    g.id === groupId
      ? {
          ...g,
          pages: g.pages.map((p) => (p.id === pageId ? { ...p, name, url } : p)),
        }
      : g
  );
}

export function deletePageFromGroup(
  groups: WorkerSavedGroup[],
  groupId: string,
  pageId: string
): WorkerSavedGroup[] {
  return groups.map((g) =>
    g.id === groupId ? { ...g, pages: g.pages.filter((p) => p.id !== pageId) } : g
  );
}
