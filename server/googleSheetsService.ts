import crypto from 'crypto';
import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';
import {
  BACKUP_HEADER_SPECS,
  SOURCE_HEADER_SPECS,
  buildDriveFileLink,
  classifyGoogleSheetsHttpError,
  findBackupRowByPostId,
  findExactHeaderIndex,
  planHeaderAdditions,
  resolveVerifiedSourceRowNumber,
} from './sheetsWriteHelpers.ts';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const DATA_DIR = path.resolve(__dirname, '..', 'data');
const UPLOADED_SA_FILE = path.resolve(DATA_DIR, 'google-service-account.json');

const GOOGLE_TOKEN_URI = 'https://oauth2.googleapis.com/token';
const SHEETS_SCOPES = [
  'https://www.googleapis.com/auth/spreadsheets',
  'https://www.googleapis.com/auth/drive.readonly',
].join(' ');
const VALID_SPREADSHEET_ID_REGEX = /^[a-zA-Z0-9_-]{10,128}$/;

interface ServiceAccountCredentials {
  client_email: string;
  private_key: string;
  project_id?: string;
  private_key_id?: string;
}

export interface ServiceAccountStatus {
  configured: boolean;
  source: 'uploaded' | 'env' | 'none';
  clientEmail: string | null;
  projectId: string | null;
  keyIdLast4: string | null;
  uploadedAt: string | null;
}

let cachedToken: {
  token: string;
  expiresAtMs: number;
  fingerprint: string;
} | null = null;

function clearCachedToken(): void {
  cachedToken = null;
}

function unwrapRawServiceAccountString(input: string): string {
  let raw = String(input || '').trim();
  if (!raw) return '';
  // Unwrap accidental surrounding quotes if pasted with quotes
  if (
    (raw.startsWith("'") && raw.endsWith("'")) ||
    (raw.startsWith('"') && raw.endsWith('"'))
  ) {
    raw = raw.slice(1, -1).trim();
  }
  // Support optional base64-encoded service account JSON
  if (!raw.startsWith('{')) {
    try {
      const decoded = Buffer.from(raw, 'base64').toString('utf8').trim();
      if (decoded.startsWith('{')) raw = decoded;
    } catch {
      // ignore
    }
  }
  return raw;
}

export function parseAndValidateServiceAccountJson(
  input: string
):
  | { ok: true; creds: ServiceAccountCredentials; keyIdLast4: string | null }
  | { ok: false; error: string } {
  const raw = unwrapRawServiceAccountString(input);
  if (!raw) {
    return { ok: false, error: 'JSON content is empty.' };
  }
  if (raw.length > 100_000) {
    return { ok: false, error: 'JSON file is too large for a Google Service Account credential.' };
  }

  let parsed: Partial<ServiceAccountCredentials> & { type?: string };
  try {
    parsed = JSON.parse(raw) as Partial<ServiceAccountCredentials> & { type?: string };
  } catch {
    return { ok: false, error: 'Invalid JSON format. Upload the exact Google Service Account .json file.' };
  }

  if (parsed.type && parsed.type !== 'service_account') {
    return {
      ok: false,
      error: `Expected a Google "service_account" JSON file (received type "${parsed.type}").`,
    };
  }
  if (typeof parsed.client_email !== 'string' || !parsed.client_email.includes('@')) {
    return { ok: false, error: 'Missing valid "client_email" in Service Account JSON.' };
  }
  if (typeof parsed.private_key !== 'string' || !parsed.private_key.includes('PRIVATE KEY')) {
    return { ok: false, error: 'Missing valid "private_key" in Service Account JSON.' };
  }

  const normalizedKey = parsed.private_key.replace(/\\n/g, '\n').trim();
  try {
    crypto.createPrivateKey(normalizedKey);
  } catch {
    return { ok: false, error: 'The "private_key" inside the JSON file is invalid or corrupted.' };
  }

  const keyId = typeof parsed.private_key_id === 'string' ? parsed.private_key_id.trim() : '';
  const keyIdLast4 = keyId.length >= 4 ? keyId.slice(-4) : null;

  return {
    ok: true,
    creds: {
      client_email: parsed.client_email.trim(),
      private_key: normalizedKey,
      project_id: typeof parsed.project_id === 'string' ? parsed.project_id.trim() : undefined,
      private_key_id: keyId || undefined,
    },
    keyIdLast4,
  };
}

function readUploadedServiceAccountRecord(): {
  creds: ServiceAccountCredentials;
  keyIdLast4: string | null;
  uploadedAt: string | null;
} | null {
  try {
    if (!fs.existsSync(UPLOADED_SA_FILE)) return null;
    const raw = fs.readFileSync(UPLOADED_SA_FILE, 'utf8');
    const wrapped = JSON.parse(raw) as {
      uploadedAt?: string;
      credentials?: unknown;
      client_email?: string;
    };
    const jsonText = wrapped.credentials ? JSON.stringify(wrapped.credentials) : raw;
    const check = parseAndValidateServiceAccountJson(jsonText);
    if (!check.ok) return null;
    return {
      creds: check.creds,
      keyIdLast4: check.keyIdLast4,
      uploadedAt: typeof wrapped.uploadedAt === 'string' ? wrapped.uploadedAt : null,
    };
  } catch {
    return null;
  }
}

function loadActiveServiceAccount(): {
  creds: ServiceAccountCredentials;
  source: 'uploaded' | 'env';
  keyIdLast4: string | null;
  uploadedAt: string | null;
} | null {
  // Priority 1: Admin-uploaded JSON (persists permanently until explicitly removed!)
  const uploaded = readUploadedServiceAccountRecord();
  if (uploaded) {
    return {
      creds: uploaded.creds,
      source: 'uploaded',
      keyIdLast4: uploaded.keyIdLast4,
      uploadedAt: uploaded.uploadedAt,
    };
  }

  // Priority 2: Server environment secret fallback
  const envRaw = (process.env.GOOGLE_SERVICE_ACCOUNT_JSON || '').trim();
  if (envRaw) {
    const check = parseAndValidateServiceAccountJson(envRaw);
    if (check.ok) {
      return {
        creds: check.creds,
        source: 'env',
        keyIdLast4: check.keyIdLast4,
        uploadedAt: null,
      };
    }
  }

  return null;
}

export function saveUploadedServiceAccountJson(
  rawJson: string
): { ok: true; status: ServiceAccountStatus } | { ok: false; error: string } {
  const check = parseAndValidateServiceAccountJson(rawJson);
  if (!check.ok) {
    return { ok: false, error: check.error };
  }

  const uploadedAt = new Date().toISOString();
  const payload = JSON.stringify({
    uploadedAt,
    credentials: {
      type: 'service_account',
      project_id: check.creds.project_id,
      private_key_id: check.creds.private_key_id,
      private_key: check.creds.private_key,
      client_email: check.creds.client_email,
    },
  });

  fs.mkdirSync(DATA_DIR, { recursive: true });
  const tmpFile = `${UPLOADED_SA_FILE}.${crypto.randomBytes(6).toString('hex')}.tmp`;
  fs.writeFileSync(tmpFile, payload, { encoding: 'utf8', mode: 0o600 });
  fs.renameSync(tmpFile, UPLOADED_SA_FILE);
  try {
    fs.chmodSync(UPLOADED_SA_FILE, 0o600);
  } catch {
    // ignore on platforms that don't support chmod
  }

  clearCachedToken();
  return {
    ok: true,
    status: {
      configured: true,
      source: 'uploaded',
      clientEmail: check.creds.client_email,
      projectId: check.creds.project_id || null,
      keyIdLast4: check.keyIdLast4,
      uploadedAt,
    },
  };
}

export function removeUploadedServiceAccountJson(): ServiceAccountStatus {
  try {
    if (fs.existsSync(UPLOADED_SA_FILE)) {
      fs.unlinkSync(UPLOADED_SA_FILE);
    }
  } catch {
    // ignore
  }
  clearCachedToken();
  return getServiceAccountStatus();
}

export function getServiceAccountStatus(): ServiceAccountStatus {
  const active = loadActiveServiceAccount();
  if (!active) {
    return {
      configured: false,
      source: 'none',
      clientEmail: null,
      projectId: null,
      keyIdLast4: null,
      uploadedAt: null,
    };
  }
  return {
    configured: true,
    source: active.source,
    clientEmail: active.creds.client_email,
    projectId: active.creds.project_id || null,
    keyIdLast4: active.keyIdLast4,
    uploadedAt: active.uploadedAt,
  };
}

async function exchangeCredentialsForAccessToken(
  creds: ServiceAccountCredentials
): Promise<{ ok: true; token: string; expiresInSec: number } | { ok: false; error: string }> {
  try {
    const nowSec = Math.floor(Date.now() / 1000);
    const header = Buffer.from(JSON.stringify({ alg: 'RS256', typ: 'JWT' })).toString('base64url');
    const claim = Buffer.from(
      JSON.stringify({
        iss: creds.client_email,
        scope: SHEETS_SCOPES,
        aud: GOOGLE_TOKEN_URI,
        iat: nowSec,
        exp: nowSec + 3600,
      })
    ).toString('base64url');

    const signingInput = `${header}.${claim}`;
    const signer = crypto.createSign('RSA-SHA256');
    signer.update(signingInput);
    signer.end();
    const signature = signer.sign(creds.private_key).toString('base64url');

    const tokenRes = await fetch(GOOGLE_TOKEN_URI, {
      method: 'POST',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      body: new URLSearchParams({
        grant_type: 'urn:ietf:params:oauth:grant-type:jwt-bearer',
        assertion: `${signingInput}.${signature}`,
      }),
    });

    if (!tokenRes.ok) {
      let detail = '';
      try {
        const errJson = (await tokenRes.json()) as { error?: string; error_description?: string };
        detail = [errJson.error, errJson.error_description].filter(Boolean).join(': ');
      } catch {
        // ignore
      }
      return {
        ok: false,
        error: `Google OAuth rejected this Service Account JSON (HTTP ${tokenRes.status}${detail ? ` — ${detail}` : ''}).`,
      };
    }

    const tokenJson = (await tokenRes.json()) as { access_token?: string; expires_in?: number };
    if (!tokenJson.access_token) {
      return { ok: false, error: 'Google OAuth did not return an access token.' };
    }

    return {
      ok: true,
      token: tokenJson.access_token,
      expiresInSec: Number(tokenJson.expires_in || 3600),
    };
  } catch (err) {
    return {
      ok: false,
      error:
        err instanceof Error
          ? `Failed to authenticate Service Account JSON: ${err.message}`
          : 'Failed to authenticate Service Account JSON.',
    };
  }
}

/**
 * Tests either a candidate unsaved Service Account JSON OR the currently active saved JSON
 * live against Google OAuth2 (and optionally checks Editor access on a target spreadsheet).
 * Never returns private_key or access token.
 */
export async function testServiceAccountCredentials(params?: {
  jsonContent?: string;
  sheetUrl?: string;
}): Promise<{
  ok: boolean;
  tokenOk: boolean;
  canRead: boolean;
  canEdit: boolean;
  sheetTitle: string | null;
  clientEmail: string | null;
  projectId: string | null;
  error?: string;
}> {
  let creds: ServiceAccountCredentials | null = null;

  if (typeof params?.jsonContent === 'string' && params.jsonContent.trim()) {
    const check = parseAndValidateServiceAccountJson(params.jsonContent);
    if (!check.ok) {
      return {
        ok: false,
        tokenOk: false,
        canRead: false,
        canEdit: false,
        sheetTitle: null,
        clientEmail: null,
        projectId: null,
        error: check.error,
      };
    }
    creds = check.creds;
  } else {
    const active = loadActiveServiceAccount();
    if (!active) {
      return {
        ok: false,
        tokenOk: false,
        canRead: false,
        canEdit: false,
        sheetTitle: null,
        clientEmail: null,
        projectId: null,
        error: 'No Service Account JSON is saved yet. Upload your .json file and click Save JSON.',
      };
    }
    creds = active.creds;
  }

  const tokenResult = await exchangeCredentialsForAccessToken(creds);
  if (!tokenResult.ok) {
    return {
      ok: false,
      tokenOk: false,
      canRead: false,
      canEdit: false,
      sheetTitle: null,
      clientEmail: creds.client_email,
      projectId: creds.project_id || null,
      error: tokenResult.error,
    };
  }

  const targetSheetUrl = (params?.sheetUrl || '').trim();
  if (!targetSheetUrl) {
    return {
      ok: true,
      tokenOk: true,
      canRead: false,
      canEdit: false,
      sheetTitle: null,
      clientEmail: creds.client_email,
      projectId: creds.project_id || null,
    };
  }

  const { spreadsheetId } = extractSpreadsheetIdAndGid(targetSheetUrl);
  if (!spreadsheetId || !VALID_SPREADSHEET_ID_REGEX.test(spreadsheetId)) {
    return {
      ok: true,
      tokenOk: true,
      canRead: false,
      canEdit: false,
      sheetTitle: null,
      clientEmail: creds.client_email,
      projectId: creds.project_id || null,
      error: 'Google OAuth succeeded, but the target sheet URL is invalid.',
    };
  }

  const driveRes = await fetch(
    `https://www.googleapis.com/drive/v3/files/${encodeURIComponent(
      spreadsheetId
    )}?fields=name,capabilities(canEdit)&supportsAllDrives=true`,
    { headers: { Authorization: `Bearer ${tokenResult.token}` } }
  );

  if (!driveRes.ok) {
    return {
      ok: false,
      tokenOk: true,
      canRead: false,
      canEdit: false,
      sheetTitle: null,
      clientEmail: creds.client_email,
      projectId: creds.project_id || null,
      error: `JSON authenticated OK, but cannot access the spreadsheet yet. Share it as Editor with ${creds.client_email}.`,
    };
  }

  const info = (await driveRes.json()) as {
    name?: string;
    capabilities?: { canEdit?: boolean };
  };
  const canEdit = Boolean(info.capabilities?.canEdit);

  return {
    ok: canEdit,
    tokenOk: true,
    canRead: true,
    canEdit,
    sheetTitle: info.name || null,
    clientEmail: creds.client_email,
    projectId: creds.project_id || null,
    error: canEdit
      ? undefined
      : `JSON authenticated OK, but access is read-only. Change ${creds.client_email} to Editor on this sheet.`,
  };
}

/**
 * Exchanges server-side Service Account credentials (uploaded persistent file first,
 * then process.env.GOOGLE_SERVICE_ACCOUNT_JSON fallback) for a short-lived Google OAuth2
 * Bearer token with Google Sheets (read/write) & Drive (read-only) scopes.
 */
export async function getServiceAccountAccessToken(): Promise<string | null> {
  const active = loadActiveServiceAccount();
  if (!active) return null;
  const creds = active.creds;

  const fingerprint = crypto
    .createHash('sha256')
    .update(`${active.source}:${creds.client_email}:${creds.private_key.slice(0, 64)}`)
    .digest('hex')
    .slice(0, 16);

  const nowMs = Date.now();
  if (cachedToken && cachedToken.fingerprint === fingerprint && cachedToken.expiresAtMs > nowMs + 60_000) {
    return cachedToken.token;
  }

  const result = await exchangeCredentialsForAccessToken(creds);
  if (!result.ok) return null;

  const ttlMs = Math.max(300, result.expiresInSec - 300) * 1000;
  cachedToken = {
    token: result.token,
    expiresAtMs: nowMs + ttlMs,
    fingerprint,
  };
  return cachedToken.token;
}

export function extractSpreadsheetIdAndGid(rawInput: string): {
  spreadsheetId: string;
  gid: string;
} {
  const trimmed = String(rawInput || '').trim();
  const idMatch = trimmed.match(/\/spreadsheets\/d\/([a-zA-Z0-9_-]{10,128})/);
  const spreadsheetId = idMatch
    ? idMatch[1]
    : VALID_SPREADSHEET_ID_REGEX.test(trimmed)
    ? trimmed
    : '';
  const gidMatch = trimmed.match(/[?&#]gid=([0-9]{1,20})/);
  const gid = gidMatch ? gidMatch[1] : '';
  return { spreadsheetId, gid };
}

export function columnIndexToA1(index: number): string {
  let n = index + 1;
  let result = '';
  while (n > 0) {
    const rem = (n - 1) % 26;
    result = String.fromCharCode(65 + rem) + result;
    n = Math.floor((n - 1) / 26);
  }
  return result || 'A';
}

interface SheetTabInfo {
  sheetId: number;
  title: string;
  columnCount: number;
  rowCount: number;
}

const spreadsheetMutexMap = new Map<string, Promise<void>>();

async function runSerializedForSpreadsheet<T>(key: string, fn: () => Promise<T>): Promise<T> {
  const previous = spreadsheetMutexMap.get(key) || Promise.resolve();
  let release!: () => void;
  const gate = new Promise<void>((resolve) => {
    release = resolve;
  });
  spreadsheetMutexMap.set(key, previous.then(() => gate));
  await previous;
  try {
    return await fn();
  } finally {
    release();
    if (spreadsheetMutexMap.get(key) === gate) {
      spreadsheetMutexMap.delete(key);
    }
  }
}

async function fetchWithSheetsRetry(
  url: string,
  init: RequestInit,
  maxRetries = 2
): Promise<Response> {
  let lastErr: unknown;
  for (let attempt = 0; attempt <= maxRetries; attempt++) {
    try {
      const res = await fetch(url, init);
      if (
        (res.status === 429 || res.status === 500 || res.status === 502 || res.status === 503 || res.status === 504) &&
        attempt < maxRetries
      ) {
        await new Promise((r) => setTimeout(r, 400 * Math.pow(2, attempt)));
        continue;
      }
      return res;
    } catch (err) {
      lastErr = err;
      if (attempt < maxRetries) {
        await new Promise((r) => setTimeout(r, 400 * Math.pow(2, attempt)));
        continue;
      }
    }
  }
  throw lastErr instanceof Error ? lastErr : new Error('Google Sheets request timed out.');
}

async function extractApiErrorMessage(res: Response): Promise<string> {
  try {
    const json = (await res.json()) as { error?: { message?: string } };
    if (json?.error?.message) return String(json.error.message);
  } catch {
    // ignore non-JSON body
  }
  return '';
}

async function resolveSheetTabInfo(
  spreadsheetId: string,
  gid: string,
  accessToken: string,
  sheetLabel = 'Google Sheet'
): Promise<{ tabInfo: SheetTabInfo | null; error?: string }> {
  const metaRes = await fetchWithSheetsRetry(
    `https://sheets.googleapis.com/v4/spreadsheets/${encodeURIComponent(
      spreadsheetId
    )}?fields=sheets(properties(sheetId,title,gridProperties(columnCount,rowCount)))`,
    { headers: { Authorization: `Bearer ${accessToken}` } }
  );
  if (!metaRes.ok) {
    const apiMessage = await extractApiErrorMessage(metaRes);
    const status = getServiceAccountStatus();
    return {
      tabInfo: null,
      error: classifyGoogleSheetsHttpError({
        status: metaRes.status,
        apiMessage,
        serviceAccountEmail: status.clientEmail,
        sheetLabel,
        action: 'metadata',
      }),
    };
  }

  const meta = (await metaRes.json()) as {
    sheets?: Array<{
      properties?: {
        sheetId?: number;
        title?: string;
        gridProperties?: { columnCount?: number; rowCount?: number };
      };
    }>;
  };
  const sheets = meta.sheets || [];
  let chosen = sheets[0];
  if (gid) {
    const found = sheets.find((s) => String(s.properties?.sheetId ?? '') === gid);
    if (!found) {
      return {
        tabInfo: null,
        error: `${sheetLabel}: Tab with gid=${gid} was not found in the spreadsheet.`,
      };
    }
    chosen = found;
  }
  if (!chosen?.properties?.title) {
    return { tabInfo: null, error: `${sheetLabel}: No worksheet tab found.` };
  }
  return {
    tabInfo: {
      sheetId: Number(chosen.properties.sheetId ?? 0),
      title: chosen.properties.title,
      columnCount: Number(chosen.properties.gridProperties?.columnCount ?? 26),
      rowCount: Number(chosen.properties.gridProperties?.rowCount ?? 1000),
    },
  };
}

async function resolveSheetTabTitle(
  spreadsheetId: string,
  gid: string,
  accessToken: string
): Promise<string | null> {
  const resolved = await resolveSheetTabInfo(spreadsheetId, gid, accessToken);
  return resolved.tabInfo?.title || null;
}

/**
 * Reads the Google Spreadsheet document title (properties.title) using either the
 * passed OAuth token or the configured Service Account token.
 */
export async function fetchSpreadsheetTitle(
  sheetUrl: string,
  googleToken = ''
): Promise<string | null> {
  const { spreadsheetId } = extractSpreadsheetIdAndGid(sheetUrl);
  if (!spreadsheetId || !VALID_SPREADSHEET_ID_REGEX.test(spreadsheetId)) {
    return null;
  }

  const token = (googleToken || '').trim() || (await getServiceAccountAccessToken()) || '';
  if (!token) return null;

  try {
    const res = await fetch(
      `https://sheets.googleapis.com/v4/spreadsheets/${encodeURIComponent(
        spreadsheetId
      )}?fields=properties.title`,
      { headers: { Authorization: `Bearer ${token}` } }
    );
    if (!res.ok) return null;
    const json = (await res.json()) as { properties?: { title?: string } };
    const title = String(json.properties?.title || '').trim();
    return title ? title.slice(0, 100) : null;
  } catch {
    return null;
  }
}

async function ensureSheetColumnCapacity(
  spreadsheetId: string,
  tabInfo: SheetTabInfo,
  neededColumnCount: number,
  accessToken: string,
  sheetLabel = 'Google Sheet'
): Promise<{ ok: boolean; error?: string }> {
  if (neededColumnCount <= tabInfo.columnCount) return { ok: true };
  const extraCols = neededColumnCount - tabInfo.columnCount;
  const res = await fetchWithSheetsRetry(
    `https://sheets.googleapis.com/v4/spreadsheets/${encodeURIComponent(spreadsheetId)}:batchUpdate`,
    {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${accessToken}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({
        requests: [
          {
            appendDimension: {
              sheetId: tabInfo.sheetId,
              dimension: 'COLUMNS',
              length: extraCols,
            },
          },
        ],
      }),
    }
  );
  if (!res.ok) {
    const apiMessage = await extractApiErrorMessage(res);
    return {
      ok: false,
      error: classifyGoogleSheetsHttpError({
        status: res.status,
        apiMessage,
        serviceAccountEmail: getServiceAccountStatus().clientEmail,
        sheetLabel,
        action: 'write',
      }),
    };
  }
  tabInfo.columnCount = neededColumnCount;
  return { ok: true };
}

async function ensureSheetRowCapacity(
  spreadsheetId: string,
  tabInfo: SheetTabInfo,
  neededRowCount: number,
  accessToken: string,
  sheetLabel = 'Backup Sheet'
): Promise<{ ok: boolean; error?: string }> {
  if (neededRowCount <= tabInfo.rowCount) return { ok: true };
  const extraRows = Math.max(neededRowCount - tabInfo.rowCount, 100);
  const res = await fetchWithSheetsRetry(
    `https://sheets.googleapis.com/v4/spreadsheets/${encodeURIComponent(spreadsheetId)}:batchUpdate`,
    {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${accessToken}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({
        requests: [
          {
            appendDimension: {
              sheetId: tabInfo.sheetId,
              dimension: 'ROWS',
              length: extraRows,
            },
          },
        ],
      }),
    }
  );
  if (!res.ok) {
    const apiMessage = await extractApiErrorMessage(res);
    return {
      ok: false,
      error: classifyGoogleSheetsHttpError({
        status: res.status,
        apiMessage,
        serviceAccountEmail: getServiceAccountStatus().clientEmail,
        sheetLabel,
        action: 'write',
      }),
    };
  }
  tabInfo.rowCount += extraRows;
  return { ok: true };
}

/**
 * Non-destructive check to confirm the Service Account can read and write (Editor role)
 * to the target Google Sheet.
 */
export async function testSheetWriteAccess(sheetUrl: string): Promise<{
  ok: boolean;
  canRead: boolean;
  canEdit: boolean;
  sheetTitle: string | null;
  clientEmail: string | null;
  error?: string;
}> {
  const status = getServiceAccountStatus();
  if (!status.configured) {
    return {
      ok: false,
      canRead: false,
      canEdit: false,
      sheetTitle: null,
      clientEmail: null,
      error: 'GOOGLE_SERVICE_ACCOUNT_JSON is not configured in Settings > Secrets.',
    };
  }

  const { spreadsheetId } = extractSpreadsheetIdAndGid(sheetUrl);
  if (!spreadsheetId || !VALID_SPREADSHEET_ID_REGEX.test(spreadsheetId)) {
    return {
      ok: false,
      canRead: false,
      canEdit: false,
      sheetTitle: null,
      clientEmail: status.clientEmail,
      error: 'Invalid Google Sheets link.',
    };
  }

  const token = await getServiceAccountAccessToken();
  if (!token) {
    return {
      ok: false,
      canRead: false,
      canEdit: false,
      sheetTitle: null,
      clientEmail: status.clientEmail,
      error: 'Unable to authenticate with Google using GOOGLE_SERVICE_ACCOUNT_JSON.',
    };
  }

  const driveRes = await fetch(
    `https://www.googleapis.com/drive/v3/files/${encodeURIComponent(
      spreadsheetId
    )}?fields=name,capabilities(canEdit)&supportsAllDrives=true`,
    { headers: { Authorization: `Bearer ${token}` } }
  );

  if (!driveRes.ok) {
    return {
      ok: false,
      canRead: false,
      canEdit: false,
      sheetTitle: null,
      clientEmail: status.clientEmail,
      error: `Service account cannot access this sheet yet. Share the sheet as Editor with ${status.clientEmail}.`,
    };
  }

  const info = (await driveRes.json()) as {
    name?: string;
    capabilities?: { canEdit?: boolean };
  };
  const canEdit = Boolean(info.capabilities?.canEdit);

  return {
    ok: canEdit,
    canRead: true,
    canEdit,
    sheetTitle: info.name || null,
    clientEmail: status.clientEmail,
    error: canEdit
      ? undefined
      : `Read-only access only. Change ${status.clientEmail} to Editor on this sheet to enable write-back.`,
  };
}

/**
 * Reads the exact original row values (TITLE, STORY, IMAGE, COMMENT) from the
 * Original Story Database Sheet using its spreadsheetId, gid, and verified row/postId.
 * Never invents or paraphrases missing values.
 */
export async function fetchOriginalSourceRowDetails(params: {
  sheetUrl: string;
  postId: string;
  sourceRowNumber?: number | null;
  imageRaw?: string;
  comment?: string;
}): Promise<{
  ok: boolean;
  rowNumber?: number;
  title?: string;
  story?: string;
  imageRaw?: string;
  comment?: string;
  error?: string;
}> {
  const saStatus = getServiceAccountStatus();
  if (!saStatus.configured) {
    return { ok: false, error: 'GOOGLE_SERVICE_ACCOUNT_JSON is not configured in Settings > Secrets.' };
  }
  const token = await getServiceAccountAccessToken();
  if (!token) {
    return { ok: false, error: 'Original Story Sheet: Unable to authenticate with Google Service Account.' };
  }

  const { spreadsheetId, gid } = extractSpreadsheetIdAndGid(params.sheetUrl);
  if (!spreadsheetId || !VALID_SPREADSHEET_ID_REGEX.test(spreadsheetId)) {
    return { ok: false, error: 'Original Story Sheet: Invalid Google Sheets URL.' };
  }

  try {
    const resolved = await resolveSheetTabInfo(spreadsheetId, gid, token, 'Original Story Sheet');
    if (!resolved.tabInfo) {
      return { ok: false, error: resolved.error || 'Original Story Sheet: Could not read spreadsheet metadata.' };
    }

    const escapedTab = `'${resolved.tabInfo.title.replace(/'/g, "''")}'`;
    const valRes = await fetchWithSheetsRetry(
      `https://sheets.googleapis.com/v4/spreadsheets/${encodeURIComponent(
        spreadsheetId
      )}/values/${encodeURIComponent(`${escapedTab}!A1:ZZ`)}?valueRenderOption=FORMATTED_VALUE`,
      { headers: { Authorization: `Bearer ${token}` } }
    );
    if (!valRes.ok) {
      const apiMessage = await extractApiErrorMessage(valRes);
      return {
        ok: false,
        error: classifyGoogleSheetsHttpError({
          status: valRes.status,
          apiMessage,
          serviceAccountEmail: saStatus.clientEmail,
          sheetLabel: 'Original Story Sheet',
          action: 'read',
        }),
      };
    }

    const valJson = (await valRes.json()) as { values?: string[][] };
    const rows = valJson.values || [];
    if (rows.length === 0) {
      return { ok: false, error: 'Original Story Sheet is empty.' };
    }

    const match = resolveVerifiedSourceRowNumber({
      rows,
      postId: params.postId,
      sourceRowNumber: params.sourceRowNumber,
      imageRaw: params.imageRaw,
      baseComment: params.comment,
    });
    if (match.rowNumber === -1) {
      return { ok: false, error: `Original Story Sheet: Post ID "${params.postId}" not found.` };
    }

    const headers = rows[0].map((h) => String(h ?? '').trim());
    const row = rows[match.rowNumber - 1] || [];
    const titleIdx = findExactHeaderIndex(headers, ['title', 'headline', 'story title', 'story_title'], false);
    const storyIdx = findExactHeaderIndex(headers, ['story', 'full story', 'full_story', 'article', 'content', 'body'], false);
    const imageIdx = findExactHeaderIndex(headers, ['image url', 'image_url', 'image link', 'image', 'photo', 'picture', 'img'], false);
    const commentIdx = findExactHeaderIndex(headers, ['comment', 'comments', 'caption', 'post comment', 'post_comment', 'split part 1'], true);

    return {
      ok: true,
      rowNumber: match.rowNumber,
      title: titleIdx !== -1 ? String(row[titleIdx] ?? '').trim() : '',
      story: storyIdx !== -1 ? String(row[storyIdx] ?? '').trim() : '',
      imageRaw: imageIdx !== -1 ? String(row[imageIdx] ?? '').trim() : '',
      comment: commentIdx !== -1 ? String(row[commentIdx] ?? '').trim() : '',
    };
  } catch (err) {
    return {
      ok: false,
      error: err instanceof Error ? `Original Story Sheet: ${err.message}` : 'Original Story Sheet read failed.',
    };
  }
}

/**
 * Writes a worker's blog link (to BOTH "URL" and "LINK"), formatted final comment (to "FINAL_COMMENT"),
 * WORKER, STATUS, and VALIDATED_AT back to the EXACT verified row in the Original Story Database Sheet.
 * Never overwrites existing source columns (ID, TITLE, STORY, IMAGE, IMAGE URL, COMMENT).
 */
export async function writePostProgressToGoogleSheet(params: {
  sheetUrl: string;
  postId: string;
  sourceRowNumber?: number | null;
  imageRaw?: string;
  comment?: string; // Base source comment used ONLY to verify row if needed
  finalComment?: string; // Formatted comment written to FINAL_COMMENT
  status?: string;
  workerName?: string;
  blogLink?: string | null;
  validatedAt?: string | null;
}): Promise<{ ok: boolean; rowNumber?: number; error?: string }> {
  const saStatus = getServiceAccountStatus();
  if (!saStatus.configured) {
    return { ok: false, error: 'GOOGLE_SERVICE_ACCOUNT_JSON is not configured in Settings > Secrets.' };
  }

  const token = await getServiceAccountAccessToken();
  if (!token) {
    return { ok: false, error: 'Original Story Sheet: Unable to authenticate with Google Service Account.' };
  }

  const { spreadsheetId, gid } = extractSpreadsheetIdAndGid(params.sheetUrl);
  if (!spreadsheetId || !VALID_SPREADSHEET_ID_REGEX.test(spreadsheetId)) {
    return { ok: false, error: 'Original Story Sheet: Invalid Google Sheets URL.' };
  }

  return runSerializedForSpreadsheet(`src:${spreadsheetId}:${gid || '0'}`, async () => {
    try {
      const resolved = await resolveSheetTabInfo(spreadsheetId, gid, token, 'Original Story Sheet');
      if (!resolved.tabInfo) {
        return {
          ok: false,
          error: resolved.error || 'Original Story Sheet: Could not read spreadsheet metadata.',
        };
      }
      const tabInfo = resolved.tabInfo;
      const escapedTab = `'${tabInfo.title.replace(/'/g, "''")}'`;

      const valRes = await fetchWithSheetsRetry(
        `https://sheets.googleapis.com/v4/spreadsheets/${encodeURIComponent(
          spreadsheetId
        )}/values/${encodeURIComponent(`${escapedTab}!A1:ZZ`)}?valueRenderOption=FORMATTED_VALUE`,
        { headers: { Authorization: `Bearer ${token}` } }
      );
      if (!valRes.ok) {
        const apiMessage = await extractApiErrorMessage(valRes);
        return {
          ok: false,
          error: classifyGoogleSheetsHttpError({
            status: valRes.status,
            apiMessage,
            serviceAccountEmail: saStatus.clientEmail,
            sheetLabel: 'Original Story Sheet',
            action: 'read',
          }),
        };
      }

      const valJson = (await valRes.json()) as { values?: string[][] };
      const rows = valJson.values || [];
      if (rows.length === 0) {
        return { ok: false, error: 'Original Story Sheet is empty.' };
      }

      const match = resolveVerifiedSourceRowNumber({
        rows,
        postId: params.postId,
        sourceRowNumber: params.sourceRowNumber,
        imageRaw: params.imageRaw,
        baseComment: params.comment,
      });
      if (match.rowNumber === -1) {
        return {
          ok: false,
          error: `Original Story Sheet: Post ID "${params.postId}" was not found (refused to write to a guessed row).`,
        };
      }
      const targetRowNumber = match.rowNumber;

      // Always ensure all 6 write-back columns exist at the end without touching source columns
      const headerPlan = planHeaderAdditions(rows[0] || [], SOURCE_HEADER_SPECS);
      const capRes = await ensureSheetColumnCapacity(
        spreadsheetId,
        tabInfo,
        headerPlan.requiredColumnCount,
        token,
        'Original Story Sheet'
      );
      if (!capRes.ok) {
        return { ok: false, error: capRes.error };
      }

      const dataUpdates: Array<{ range: string; values: string[][] }> = headerPlan.headerAdditions.map(
        (add) => ({
          range: `${escapedTab}!${columnIndexToA1(add.colIndex)}1`,
          values: [[add.header]],
        })
      );

      if (params.blogLink !== undefined) {
        const cleanLink = params.blogLink || '';
        dataUpdates.push({
          range: `${escapedTab}!${columnIndexToA1(headerPlan.colIndexByKey.url)}${targetRowNumber}`,
          values: [[cleanLink]],
        });
        dataUpdates.push({
          range: `${escapedTab}!${columnIndexToA1(headerPlan.colIndexByKey.link)}${targetRowNumber}`,
          values: [[cleanLink]],
        });
      }

      if (params.finalComment !== undefined) {
        dataUpdates.push({
          range: `${escapedTab}!${columnIndexToA1(headerPlan.colIndexByKey.finalComment)}${targetRowNumber}`,
          values: [[params.finalComment]],
        });
      }

      if (params.workerName !== undefined) {
        dataUpdates.push({
          range: `${escapedTab}!${columnIndexToA1(headerPlan.colIndexByKey.worker)}${targetRowNumber}`,
          values: [[params.workerName]],
        });
      }

      if (params.status !== undefined) {
        dataUpdates.push({
          range: `${escapedTab}!${columnIndexToA1(headerPlan.colIndexByKey.status)}${targetRowNumber}`,
          values: [[params.status]],
        });
      }

      if (params.validatedAt !== undefined) {
        dataUpdates.push({
          range: `${escapedTab}!${columnIndexToA1(headerPlan.colIndexByKey.validatedAt)}${targetRowNumber}`,
          values: [[params.validatedAt || '']],
        });
      }

      if (dataUpdates.length === 0) {
        return { ok: true, rowNumber: targetRowNumber };
      }

      const writeRes = await fetchWithSheetsRetry(
        `https://sheets.googleapis.com/v4/spreadsheets/${encodeURIComponent(
          spreadsheetId
        )}/values:batchUpdate`,
        {
          method: 'POST',
          headers: {
            Authorization: `Bearer ${token}`,
            'Content-Type': 'application/json',
          },
          body: JSON.stringify({
            valueInputOption: 'RAW',
            data: dataUpdates,
          }),
        }
      );

      if (!writeRes.ok) {
        const apiMessage = await extractApiErrorMessage(writeRes);
        return {
          ok: false,
          error: classifyGoogleSheetsHttpError({
            status: writeRes.status,
            apiMessage,
            serviceAccountEmail: saStatus.clientEmail,
            sheetLabel: 'Original Story Sheet',
            action: 'write',
          }),
        };
      }

      return { ok: true, rowNumber: targetRowNumber };
    } catch (err) {
      return {
        ok: false,
        error:
          err instanceof Error
            ? `Original Story Sheet: ${err.message}`
            : 'Original Story Sheet write-back failed.',
      };
    }
  });
}

/**
 * Idempotently upserts exactly ONE row per post ID in the configured Backup Spreadsheet.
 * Headers ensured without overwriting existing data:
 *   ID, TITLE, STORY, IMAGE, image, COMMENT, URL, LINK, WORKER, STATUS, VALIDATED_AT
 * Never appends a duplicate row for the same post ID (serialized per spreadsheet + verified before write).
 */
export async function upsertPostBackupRowInGoogleSheet(params: {
  sheetUrl: string;
  postId: string;
  title: string;
  story: string;
  imageRaw: string;
  driveFileId?: string | null;
  finalComment: string;
  blogUrl: string;
  workerName: string;
  status: string;
  validatedAt: string; // Blank ('') until a step is validated
}): Promise<{ ok: boolean; rowNumber?: number; action?: 'inserted' | 'updated'; error?: string }> {
  const saStatus = getServiceAccountStatus();
  if (!saStatus.configured) {
    return { ok: false, error: 'GOOGLE_SERVICE_ACCOUNT_JSON is not configured in Settings > Secrets.' };
  }

  const cleanPostId = String(params.postId || '').trim();
  if (!cleanPostId) {
    return { ok: false, error: 'Backup Sheet: Cannot upsert row without a post ID.' };
  }

  const token = await getServiceAccountAccessToken();
  if (!token) {
    return { ok: false, error: 'Backup Sheet: Unable to authenticate with Google Service Account.' };
  }

  const { spreadsheetId, gid } = extractSpreadsheetIdAndGid(params.sheetUrl);
  if (!spreadsheetId || !VALID_SPREADSHEET_ID_REGEX.test(spreadsheetId)) {
    return { ok: false, error: 'Backup Sheet: Invalid Google Sheets URL.' };
  }

  return runSerializedForSpreadsheet(`bak:${spreadsheetId}:${gid || '0'}`, async () => {
    try {
      const resolved = await resolveSheetTabInfo(spreadsheetId, gid, token, 'Backup Sheet');
      if (!resolved.tabInfo) {
        return {
          ok: false,
          error: resolved.error || 'Backup Sheet: Could not read spreadsheet metadata.',
        };
      }
      const tabInfo = resolved.tabInfo;
      const escapedTab = `'${tabInfo.title.replace(/'/g, "''")}'`;

      const valRes = await fetchWithSheetsRetry(
        `https://sheets.googleapis.com/v4/spreadsheets/${encodeURIComponent(
          spreadsheetId
        )}/values/${encodeURIComponent(`${escapedTab}!A1:ZZ`)}?valueRenderOption=FORMATTED_VALUE`,
        { headers: { Authorization: `Bearer ${token}` } }
      );
      if (!valRes.ok) {
        const apiMessage = await extractApiErrorMessage(valRes);
        return {
          ok: false,
          error: classifyGoogleSheetsHttpError({
            status: valRes.status,
            apiMessage,
            serviceAccountEmail: saStatus.clientEmail,
            sheetLabel: 'Backup Sheet',
            action: 'read',
          }),
        };
      }

      const valJson = (await valRes.json()) as { values?: string[][] };
      const rows = valJson.values || [];
      const existingHeaders = rows.length > 0 ? rows[0] : [];

      const headerPlan = planHeaderAdditions(existingHeaders, BACKUP_HEADER_SPECS);
      const colCap = await ensureSheetColumnCapacity(
        spreadsheetId,
        tabInfo,
        headerPlan.requiredColumnCount,
        token,
        'Backup Sheet'
      );
      if (!capResOk(colCap)) return { ok: false, error: colCap.error };

      const idColIndex = headerPlan.colIndexByKey.id;
      const existingRowNumber = findBackupRowByPostId(rows, idColIndex, cleanPostId);
      const action: 'inserted' | 'updated' = existingRowNumber !== -1 ? 'updated' : 'inserted';
      const targetRowNumber = existingRowNumber !== -1 ? existingRowNumber : Math.max(rows.length + 1, 2);

      const rowCap = await ensureSheetRowCapacity(
        spreadsheetId,
        tabInfo,
        targetRowNumber,
        token,
        'Backup Sheet'
      );
      if (!rowCap.ok) return { ok: false, error: rowCap.error };

      const dataUpdates: Array<{ range: string; values: string[][] }> = headerPlan.headerAdditions.map(
        (add) => ({
          range: `${escapedTab}!${columnIndexToA1(add.colIndex)}1`,
          values: [[add.header]],
        })
      );

      const driveLink = buildDriveFileLink(params.driveFileId, params.imageRaw);
      const cleanBlogUrl = String(params.blogUrl || '').trim();
      const rowValuesByKey: Record<string, string> = {
        id: cleanPostId,
        title: params.title || '',
        story: params.story || '',
        image: params.imageRaw || '',
        driveLink,
        comment: params.finalComment || '',
        url: cleanBlogUrl,
        link: cleanBlogUrl,
        worker: params.workerName || '',
        status: params.status || '',
        validatedAt: params.validatedAt || '',
      };

      for (const [key, value] of Object.entries(rowValuesByKey)) {
        const colIdx = headerPlan.colIndexByKey[key];
        if (typeof colIdx === 'number' && colIdx >= 0) {
          dataUpdates.push({
            range: `${escapedTab}!${columnIndexToA1(colIdx)}${targetRowNumber}`,
            values: [[value]],
          });
        }
      }

      const writeRes = await fetchWithSheetsRetry(
        `https://sheets.googleapis.com/v4/spreadsheets/${encodeURIComponent(
          spreadsheetId
        )}/values:batchUpdate`,
        {
          method: 'POST',
          headers: {
            Authorization: `Bearer ${token}`,
            'Content-Type': 'application/json',
          },
          body: JSON.stringify({
            valueInputOption: 'RAW',
            data: dataUpdates,
          }),
        }
      );

      if (!writeRes.ok) {
        const apiMessage = await extractApiErrorMessage(writeRes);
        return {
          ok: false,
          error: classifyGoogleSheetsHttpError({
            status: writeRes.status,
            apiMessage,
            serviceAccountEmail: saStatus.clientEmail,
            sheetLabel: 'Backup Sheet',
            action: 'write',
          }),
        };
      }

      return { ok: true, rowNumber: targetRowNumber, action };
    } catch (err) {
      return {
        ok: false,
        error: err instanceof Error ? `Backup Sheet: ${err.message}` : 'Backup Sheet write failed.',
      };
    }
  });
}

function capResOk(r: { ok: boolean; error?: string }): r is { ok: true } {
  return r.ok;
}

/**
 * Proactively ensures all 6 source write-back headers (URL, LINK, FINAL_COMMENT,
 * WORKER, STATUS, VALIDATED_AT) exist in row 1 of the target Story Database Sheet
 * without touching unrelated columns or existing source COMMENT / IMAGE URL headers.
 */
export async function ensureUrlColumnInGoogleSheet(
  sheetUrl: string
): Promise<{ ok: boolean; created?: boolean; error?: string }> {
  const saStatus = getServiceAccountStatus();
  if (!saStatus.configured) {
    return { ok: false, error: 'GOOGLE_SERVICE_ACCOUNT_JSON is not configured in Settings > Secrets.' };
  }
  const token = await getServiceAccountAccessToken();
  if (!token) {
    return { ok: false, error: 'Original Story Sheet: Unable to authenticate with Google Service Account.' };
  }

  const { spreadsheetId, gid } = extractSpreadsheetIdAndGid(sheetUrl);
  if (!spreadsheetId || !VALID_SPREADSHEET_ID_REGEX.test(spreadsheetId)) {
    return { ok: false, error: 'Original Story Sheet: Invalid sheet URL.' };
  }

  try {
    const resolved = await resolveSheetTabInfo(spreadsheetId, gid, token, 'Original Story Sheet');
    if (!resolved.tabInfo) {
      return { ok: false, error: resolved.error || 'Could not read spreadsheet metadata.' };
    }
    const tabInfo = resolved.tabInfo;
    const escapedTab = `'${tabInfo.title.replace(/'/g, "''")}'`;
    const valRes = await fetchWithSheetsRetry(
      `https://sheets.googleapis.com/v4/spreadsheets/${encodeURIComponent(
        spreadsheetId
      )}/values/${encodeURIComponent(`${escapedTab}!1:1`)}?valueRenderOption=FORMATTED_VALUE`,
      { headers: { Authorization: `Bearer ${token}` } }
    );
    if (!valRes.ok) {
      const apiMessage = await extractApiErrorMessage(valRes);
      return {
        ok: false,
        error: classifyGoogleSheetsHttpError({
          status: valRes.status,
          apiMessage,
          serviceAccountEmail: saStatus.clientEmail,
          sheetLabel: 'Original Story Sheet',
          action: 'read',
        }),
      };
    }

    const valJson = (await valRes.json()) as { values?: string[][] };
    const headers = (valJson.values?.[0] || []).map((h) => String(h ?? '').trim());
    const headerPlan = planHeaderAdditions(headers, SOURCE_HEADER_SPECS);
    if (headerPlan.headerAdditions.length === 0) {
      return { ok: true, created: false };
    }

    const capRes = await ensureSheetColumnCapacity(
      spreadsheetId,
      tabInfo,
      headerPlan.requiredColumnCount,
      token,
      'Original Story Sheet'
    );
    if (!capRes.ok) return { ok: false, error: capRes.error };

    const writeRes = await fetchWithSheetsRetry(
      `https://sheets.googleapis.com/v4/spreadsheets/${encodeURIComponent(
        spreadsheetId
      )}/values:batchUpdate`,
      {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${token}`,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({
          valueInputOption: 'RAW',
          data: headerPlan.headerAdditions.map((add) => ({
            range: `${escapedTab}!${columnIndexToA1(add.colIndex)}1`,
            values: [[add.header]],
          })),
        }),
      }
    );
    if (!writeRes.ok) {
      const apiMessage = await extractApiErrorMessage(writeRes);
      return {
        ok: false,
        error: classifyGoogleSheetsHttpError({
          status: writeRes.status,
          apiMessage,
          serviceAccountEmail: saStatus.clientEmail,
          sheetLabel: 'Original Story Sheet',
          action: 'write',
        }),
      };
    }
    return { ok: true, created: true };
  } catch (err) {
    return {
      ok: false,
      error: err instanceof Error ? err.message : 'Unable to ensure source write-back columns.',
    };
  }
}

/**
 * Ensures the original Google Sheet has URL, LINK, FINAL_COMMENT, WORKER, STATUS, VALIDATED_AT
 * and writes the worker's validated link + final formatted comment to the exact verified row.
 */
export async function writePostUrlToGoogleSheet(params: {
  sheetUrl: string;
  postId: string;
  url: string;
  finalComment?: string;
  workerName?: string;
  status?: string;
  validatedAt?: string;
  sourceRowNumber?: number | null;
  imageRaw?: string;
  comment?: string;
}): Promise<{ ok: boolean; rowNumber?: number; error?: string }> {
  return writePostProgressToGoogleSheet({
    sheetUrl: params.sheetUrl,
    postId: params.postId,
    sourceRowNumber: params.sourceRowNumber,
    imageRaw: params.imageRaw,
    comment: params.comment,
    finalComment: params.finalComment,
    workerName: params.workerName,
    status: params.status,
    blogLink: params.url,
    validatedAt: params.validatedAt,
  });
}

/**
 * Writes updated AdSense Codes 1..4 back to the Config Google Sheet (matching key rows
 * in column A and writing values to column B with valueInputOption=RAW).
 */
export async function writeAdsenseConfigToGoogleSheet(params: {
  sheetUrl: string;
  defaultGid?: number;
  adsenseCodes: [string, string, string, string];
  matchKeyFn: (raw: string) => string | null;
}): Promise<{ targetSheet: string; updatedCount: number }> {
  const status = getServiceAccountStatus();
  if (!status.configured) {
    throw new Error('GOOGLE_SERVICE_ACCOUNT_JSON is not configured in Settings > Secrets.');
  }

  const token = await getServiceAccountAccessToken();
  if (!token) {
    throw new Error('Unable to authenticate with Google Service Account.');
  }

  const { spreadsheetId, gid } = extractSpreadsheetIdAndGid(params.sheetUrl);
  if (!spreadsheetId || !VALID_SPREADSHEET_ID_REGEX.test(spreadsheetId)) {
    throw new Error('Invalid Config Google Sheet URL.');
  }

  const tabTitle = await resolveSheetTabTitle(
    spreadsheetId,
    gid || (params.defaultGid !== undefined ? String(params.defaultGid) : ''),
    token
  );
  if (!tabTitle) {
    throw new Error(
      `Unable to open Config Sheet. Share it as Editor with ${status.clientEmail}.`
    );
  }

  const escapedTab = `'${tabTitle.replace(/'/g, "''")}'`;
  const valRes = await fetch(
    `https://sheets.googleapis.com/v4/spreadsheets/${encodeURIComponent(
      spreadsheetId
    )}/values/${encodeURIComponent(`${escapedTab}!A:Z`)}?valueRenderOption=FORMATTED_VALUE`,
    { headers: { Authorization: `Bearer ${token}` } }
  );
  if (!valRes.ok) {
    throw new Error(
      `Cannot read Config Sheet (HTTP ${valRes.status}). Make sure ${status.clientEmail} has Editor access.`
    );
  }

  const valJson = (await valRes.json()) as { values?: string[][] };
  const rows = valJson.values || [];

  const desiredEntries: Array<{ key: string; value: string }> = [
    { key: 'ADSENSE_CODE_1', value: params.adsenseCodes[0] || '' },
    { key: 'ADSENSE_CODE_2', value: params.adsenseCodes[1] || '' },
    { key: 'ADSENSE_CODE_3', value: params.adsenseCodes[2] || '' },
    { key: 'ADSENSE_CODE_4', value: params.adsenseCodes[3] || '' },
  ];

  const keyRowMap = new Map<string, { rowNumber: number; valueCol: number }>();
  for (let r = 0; r < rows.length; r++) {
    const row = rows[r] || [];
    for (let c = 0; c < row.length; c++) {
      const matched = params.matchKeyFn(String(row[c] ?? ''));
      if (matched && !keyRowMap.has(matched)) {
        keyRowMap.set(matched, { rowNumber: r + 1, valueCol: c + 1 });
      }
    }
  }

  const updates: Array<{ range: string; values: string[][] }> = [];
  const toAppend: string[][] = [];

  for (const entry of desiredEntries) {
    const existing = keyRowMap.get(entry.key);
    if (existing) {
      updates.push({
        range: `${escapedTab}!${columnIndexToA1(existing.valueCol)}${existing.rowNumber}`,
        values: [[entry.value]],
      });
    } else if (entry.value.trim()) {
      toAppend.push([entry.key, entry.value]);
    }
  }

  if (updates.length > 0) {
    const batchRes = await fetch(
      `https://sheets.googleapis.com/v4/spreadsheets/${encodeURIComponent(
        spreadsheetId
      )}/values:batchUpdate`,
      {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${token}`,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({
          valueInputOption: 'RAW',
          data: updates,
        }),
      }
    );
    if (!batchRes.ok) {
      throw new Error(
        `Write failed (HTTP ${batchRes.status}). Make sure ${status.clientEmail} has Editor permission on the Config Sheet.`
      );
    }
  }

  if (toAppend.length > 0) {
    const appendRes = await fetch(
      `https://sheets.googleapis.com/v4/spreadsheets/${encodeURIComponent(
        spreadsheetId
      )}/values/${encodeURIComponent(`${escapedTab}!A:B`)}:append?valueInputOption=RAW&insertDataOption=INSERT_ROWS`,
      {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${token}`,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({ values: toAppend }),
      }
    );
    if (!appendRes.ok) {
      throw new Error(
        `Append failed (HTTP ${appendRes.status}). Make sure ${status.clientEmail} has Editor permission on the Config Sheet.`
      );
    }
  }

  return { targetSheet: tabTitle, updatedCount: updates.length + toAppend.length };
}
