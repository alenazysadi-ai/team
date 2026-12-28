export const BACKUP_SHEET_HEADERS = [
  'ID',
  'TITLE',
  'STORY',
  'IMAGE',
  'image',
  'COMMENT',
  'URL',
  'LINK',
  'WORKER',
  'STATUS',
  'VALIDATED_AT',
] as const;

export const SOURCE_WRITEBACK_HEADERS = [
  'URL',
  'LINK',
  'FINAL_COMMENT',
  'WORKER',
  'STATUS',
  'VALIDATED_AT',
] as const;

export interface HeaderPlan {
  colIndexByKey: Record<string, number>;
  updatedHeaders: string[];
  headerAdditions: Array<{ colIndex: number; header: string }>;
  requiredColumnCount: number;
}

export function normalizeCellLower(val: unknown): string {
  return String(val ?? '').trim().toLowerCase();
}

export function normalizeComparableText(val: unknown): string {
  return String(val ?? '')
    .replace(/\r\n/g, '\n')
    .replace(/\s+/g, ' ')
    .trim()
    .toLowerCase();
}

export function extractDriveFileIdFromValue(raw: string): string {
  const s = String(raw || '').trim();
  if (!s) return '';
  const m1 = s.match(/\/file\/d\/([a-zA-Z0-9_-]{10,128})/);
  if (m1) return m1[1];
  const m2 = s.match(/[?&]id=([a-zA-Z0-9_-]{10,128})/);
  if (m2) return m2[1];
  const m3 = s.match(/lh3\.googleusercontent\.com\/d\/([a-zA-Z0-9_-]{10,128})/);
  if (m3) return m3[1];
  return '';
}

export function buildDriveFileLink(driveFileId?: string | null, imageRaw?: string | null): string {
  const rawId = String(driveFileId || '').trim();
  const resolvedId = /^[a-zA-Z0-9_-]{10,128}$/.test(rawId)
    ? rawId
    : extractDriveFileIdFromValue(String(imageRaw || ''));
  if (!resolvedId) return '';
  return `https://drive.google.com/file/d/${resolvedId}/view`;
}

export function findExactHeaderIndex(
  headers: string[],
  candidates: string[],
  exactOnly = false,
  caseSensitive = false
): number {
  const normalizedHeaders = headers.map((h) =>
    caseSensitive ? String(h ?? '').trim() : normalizeCellLower(h)
  );
  const normalizedCandidates = candidates.map((c) =>
    caseSensitive ? String(c ?? '').trim() : normalizeCellLower(c)
  );

  for (const c of normalizedCandidates) {
    const exact = normalizedHeaders.indexOf(c);
    if (exact !== -1) return exact;
  }
  if (exactOnly) return -1;

  const lowerHeaders = headers.map((h) => normalizeCellLower(h));
  const lowerCandidates = candidates.map((c) => normalizeCellLower(c));
  for (const c of lowerCandidates) {
    const partial = lowerHeaders.findIndex((h) => h.includes(c));
    if (partial !== -1) return partial;
  }
  return -1;
}

export function planHeaderAdditions(
  existingHeaders: string[],
  specs: Array<{
    key: string;
    candidates: string[];
    header: string;
    exactOnly?: boolean;
    caseSensitive?: boolean;
  }>
): HeaderPlan {
  const updatedHeaders = existingHeaders.map((h) => String(h ?? '').trim());
  const colIndexByKey: Record<string, number> = {};
  const headerAdditions: Array<{ colIndex: number; header: string }> = [];
  let nextCol = updatedHeaders.length;

  for (const spec of specs) {
    const existingIdx = findExactHeaderIndex(
      updatedHeaders,
      spec.candidates,
      Boolean(spec.exactOnly),
      Boolean(spec.caseSensitive)
    );
    if (existingIdx !== -1) {
      colIndexByKey[spec.key] = existingIdx;
      continue;
    }
    const colIndex = nextCol++;
    updatedHeaders[colIndex] = spec.header;
    colIndexByKey[spec.key] = colIndex;
    headerAdditions.push({ colIndex, header: spec.header });
  }

  return {
    colIndexByKey,
    updatedHeaders,
    headerAdditions,
    requiredColumnCount: nextCol,
  };
}

export const SOURCE_HEADER_SPECS = [
  { key: 'url', candidates: ['url'], header: 'URL', exactOnly: true },
  { key: 'link', candidates: ['link'], header: 'LINK', exactOnly: true },
  {
    key: 'finalComment',
    candidates: ['final_comment', 'final comment', 'comment_with_url', 'updated_comment'],
    header: 'FINAL_COMMENT',
    exactOnly: true,
  },
  {
    key: 'worker',
    candidates: ['worker', 'assigned worker', 'assigned_to'],
    header: 'WORKER',
    exactOnly: true,
  },
  {
    key: 'status',
    candidates: ['status', 'workflow status', 'workflow_status'],
    header: 'STATUS',
    exactOnly: true,
  },
  {
    key: 'validatedAt',
    candidates: ['validated_at', 'validated at', 'done_at'],
    header: 'VALIDATED_AT',
    exactOnly: true,
  },
];

export const BACKUP_HEADER_SPECS = [
  { key: 'id', candidates: ['id', 'post id', 'post_id'], header: 'ID', exactOnly: true },
  { key: 'title', candidates: ['title'], header: 'TITLE', exactOnly: true },
  { key: 'story', candidates: ['story'], header: 'STORY', exactOnly: true },
  { key: 'image', candidates: ['IMAGE'], header: 'IMAGE', exactOnly: true, caseSensitive: true },
  {
    key: 'driveLink',
    candidates: ['image', 'DRIVE LINK', 'drive link', 'drive_link'],
    header: 'image',
    exactOnly: true,
    caseSensitive: true,
  },
  { key: 'comment', candidates: ['comment'], header: 'COMMENT', exactOnly: true },
  { key: 'url', candidates: ['url'], header: 'URL', exactOnly: true },
  { key: 'link', candidates: ['link'], header: 'LINK', exactOnly: true },
  { key: 'worker', candidates: ['worker'], header: 'WORKER', exactOnly: true },
  { key: 'status', candidates: ['status'], header: 'STATUS', exactOnly: true },
  { key: 'validatedAt', candidates: ['validated_at', 'validated at'], header: 'VALIDATED_AT', exactOnly: true },
];

export function resolveVerifiedSourceRowNumber(params: {
  rows: string[][];
  postId: string;
  sourceRowNumber?: number | null;
  imageRaw?: string;
  baseComment?: string;
}): { rowNumber: number; matchedBy: 'hinted_id' | 'scan_id' | 'hinted_image' | 'hinted_comment' | 'scan_image' | 'scan_comment' | 'synthetic_row' | 'none' } {
  const { rows, postId, sourceRowNumber, imageRaw, baseComment } = params;
  if (!Array.isArray(rows) || rows.length < 2) {
    return { rowNumber: -1, matchedBy: 'none' };
  }

  const headers = (rows[0] || []).map((h) => String(h ?? '').trim());
  const idIdx = findExactHeaderIndex(headers, ['id', 'post id', 'post_id', 'record id', 'record_id'], false);
  const imageIdx = findExactHeaderIndex(
    headers,
    ['image url', 'image_url', 'image link', 'image', 'drive image', 'drive', 'photo', 'picture', 'img'],
    false
  );
  const primaryCommentIdx = findExactHeaderIndex(
    headers,
    ['comment', 'comments', 'caption', 'post comment', 'post_comment'],
    true
  );
  const splitPart1Idx = findExactHeaderIndex(
    headers,
    ['split part 1', 'split_part_1', 'split part1', 'splitpart1'],
    false
  );

  const targetIdLower = normalizeCellLower(postId);
  const targetImageLower = normalizeCellLower(imageRaw);
  const targetDriveId = extractDriveFileIdFromValue(imageRaw || '');
  const targetCommentNorm = normalizeComparableText(baseComment);

  const hintedRow =
    typeof sourceRowNumber === 'number' &&
    Number.isInteger(sourceRowNumber) &&
    sourceRowNumber >= 2 &&
    sourceRowNumber <= rows.length
      ? sourceRowNumber
      : -1;

  const rowMatchesImage = (rowIdx: number): boolean => {
    if (imageIdx === -1 || !targetImageLower) return false;
    const cellRaw = String(rows[rowIdx]?.[imageIdx] ?? '').trim();
    if (!cellRaw) return false;
    if (cellRaw.toLowerCase() === targetImageLower) return true;
    if (targetDriveId) {
      const cellDriveId = extractDriveFileIdFromValue(cellRaw);
      if (cellDriveId && cellDriveId === targetDriveId) return true;
    }
    return false;
  };

  const rowMatchesComment = (rowIdx: number): boolean => {
    if (!targetCommentNorm) return false;
    if (primaryCommentIdx !== -1) {
      const cellNorm = normalizeComparableText(rows[rowIdx]?.[primaryCommentIdx]);
      if (cellNorm && cellNorm === targetCommentNorm) return true;
    }
    if (splitPart1Idx !== -1) {
      const splitNorm = normalizeComparableText(rows[rowIdx]?.[splitPart1Idx]);
      if (splitNorm && splitNorm === targetCommentNorm) return true;
    }
    return false;
  };

  // 1. Strict ID verification: check hinted sourceRowNumber first, then full-sheet exact ID scan.
  //    Never write to a guessed row when an ID column exists and targetIdLower is non-empty!
  if (idIdx !== -1 && targetIdLower) {
    if (hintedRow !== -1 && normalizeCellLower(rows[hintedRow - 1]?.[idIdx]) === targetIdLower) {
      return { rowNumber: hintedRow, matchedBy: 'hinted_id' };
    }
    for (let i = 1; i < rows.length; i++) {
      if (normalizeCellLower(rows[i]?.[idIdx]) === targetIdLower) {
        return { rowNumber: i + 1, matchedBy: 'scan_id' };
      }
    }
    // Check explicit synthetic ROW-N IDs only if the ID column doesn't contain it
    const rowMatch = /^row-(\d+)$/i.exec(targetIdLower);
    if (rowMatch) {
      const parsedRow = parseInt(rowMatch[1], 10);
      if (parsedRow >= 2 && parsedRow <= rows.length) {
        return { rowNumber: parsedRow, matchedBy: 'synthetic_row' };
      }
    }
    return { rowNumber: -1, matchedBy: 'none' };
  }

  // 2. Sheets without an ID column: verify hinted row against image/comment before accepting it
  if (hintedRow !== -1) {
    if (rowMatchesImage(hintedRow - 1)) return { rowNumber: hintedRow, matchedBy: 'hinted_image' };
    if (rowMatchesComment(hintedRow - 1)) return { rowNumber: hintedRow, matchedBy: 'hinted_comment' };
  }

  if (imageIdx !== -1 && targetImageLower) {
    for (let i = 1; i < rows.length; i++) {
      if (rowMatchesImage(i)) return { rowNumber: i + 1, matchedBy: 'scan_image' };
    }
  }

  if (targetCommentNorm) {
    for (let i = 1; i < rows.length; i++) {
      if (rowMatchesComment(i)) return { rowNumber: i + 1, matchedBy: 'scan_comment' };
    }
  }

  const rowMatch = /^row-(\d+)$/i.exec(targetIdLower);
  if (rowMatch) {
    const parsedRow = parseInt(rowMatch[1], 10);
    if (parsedRow >= 2 && parsedRow <= rows.length) {
      return { rowNumber: parsedRow, matchedBy: 'synthetic_row' };
    }
  }

  return { rowNumber: -1, matchedBy: 'none' };
}

export function findBackupRowByPostId(
  rows: string[][],
  idColIndex: number,
  postId: string
): number {
  const target = normalizeCellLower(postId);
  if (!target || idColIndex < 0 || !Array.isArray(rows)) return -1;
  for (let i = 1; i < rows.length; i++) {
    if (normalizeCellLower(rows[i]?.[idColIndex]) === target) {
      return i + 1; // 1-based row number
    }
  }
  return -1;
}

export function classifyGoogleSheetsHttpError(params: {
  status: number;
  apiMessage?: string;
  serviceAccountEmail?: string | null;
  sheetLabel?: string;
  action?: 'read' | 'write' | 'auth' | 'metadata';
}): string {
  const label = params.sheetLabel || 'Google Sheet';
  const email = params.serviceAccountEmail || 'your Service Account';
  const detail = String(params.apiMessage || '').trim();

  if (params.status === 401) {
    return `${label}: Authentication failed (HTTP 401). Check GOOGLE_SERVICE_ACCOUNT_JSON credentials in Settings > Secrets.`;
  }
  if (params.status === 403) {
    if (params.action === 'write') {
      return `${label}: Write permission denied (HTTP 403). Share this sheet as Editor with ${email}.`;
    }
    return `${label}: Permission denied (HTTP 403). Share this sheet as Editor with ${email}.`;
  }
  if (params.status === 404) {
    return `${label}: Spreadsheet or tab not found (HTTP 404). Verify the Sheet URL and tab ID.`;
  }
  if (params.status === 429) {
    return `${label}: Google Sheets rate limit hit (HTTP 429). Please retry shortly.`;
  }
  return `${label}: ${params.action || 'request'} failed (HTTP ${params.status})${detail ? ` — ${detail}` : '.'}`;
}
