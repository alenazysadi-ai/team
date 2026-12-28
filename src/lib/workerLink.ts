export const DEFAULT_PUBLIC_BASE_URL = 'https://fahdteam.ai.studio';

export const RESERVED_APP_PATHS = new Set([
  'api',
  'assets',
  'favicon.ico',
  'robots.txt',
  'manifest.json',
  'admin',
  'settings',
  'login',
  'auth',
  'static',
  'public',
  'w',
]);

export function slugifyWorkerName(name: string): string {
  return (name || '')
    .normalize('NFKD')
    .replace(/[\u0300-\u036f]/g, '')
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 48);
}

export function extractWorkerTokenFromLocation(
  search: string,
  pathname = '/'
): string | null {
  try {
    const params = new URLSearchParams(search || '');
    const queryToken = (params.get('w') || params.get('worker') || '').trim();
    if (queryToken) {
      return queryToken;
    }
  } catch {
    // ignore malformed query strings
  }

  const cleanPath = (pathname || '').trim();
  const pathMatch = /^\/w\/([a-zA-Z0-9_-]{8,128})\/?$/.exec(cleanPath);
  if (pathMatch?.[1]) {
    return pathMatch[1];
  }

  const slugMatch = /^\/([a-zA-Z0-9][a-zA-Z0-9_-]{0,79})\/?$/.exec(cleanPath);
  if (slugMatch?.[1]) {
    const candidate = slugMatch[1];
    if (!candidate.includes('.') && !RESERVED_APP_PATHS.has(candidate.toLowerCase())) {
      return candidate;
    }
  }

  return null;
}

export function isPrivateDevPreviewHost(hostname: string): boolean {
  const host = (hostname || '').trim().toLowerCase();
  return host.startsWith('ais-dev-');
}

export function isAiStudioPreviewHost(hostname: string): boolean {
  const host = (hostname || '').trim().toLowerCase();
  return host.startsWith('ais-dev-') || host.startsWith('ais-pre-');
}

const BLOCKED_NON_APP_HOSTS = new Set([
  'aistudio.google.com',
  'docs.google.com',
  'sheets.google.com',
  'drive.google.com',
  'forms.google.com',
  'forms.gle',
  'google.com',
  'www.google.com',
  'facebook.com',
  'www.facebook.com',
  'm.facebook.com',
  'instagram.com',
  'www.instagram.com',
  'youtube.com',
  'www.youtube.com',
  'youtu.be',
]);

export function isBlockedNonAppHost(hostname: string): boolean {
  const host = (hostname || '').trim().toLowerCase();
  return BLOCKED_NON_APP_HOSTS.has(host) || host.endsWith('.docs.google.com') || host.endsWith('.drive.google.com');
}

export function isBlockedNonAppUrl(raw: string): boolean {
  const trimmed = (raw || '').trim();
  if (!trimmed) return false;
  const withProtocol = /^https?:\/\//i.test(trimmed) ? trimmed : `https://${trimmed}`;
  try {
    const parsed = new URL(withProtocol);
    return isBlockedNonAppHost(parsed.hostname);
  } catch {
    return false;
  }
}

export function normalizePublicBaseUrl(raw: string): string | null {
  const trimmed = (raw || '').trim();
  if (!trimmed) return null;

  const withProtocol = /^https?:\/\//i.test(trimmed) ? trimmed : `https://${trimmed}`;
  try {
    const parsed = new URL(withProtocol);
    if (parsed.protocol !== 'https:' && parsed.protocol !== 'http:') {
      return null;
    }
    if (!parsed.hostname) return null;
    if (parsed.protocol === 'http:' && parsed.hostname !== 'localhost' && parsed.hostname !== '127.0.0.1') {
      return null;
    }
    if (isBlockedNonAppHost(parsed.hostname)) {
      return null;
    }
    return parsed.origin;
  } catch {
    return null;
  }
}

export function buildWorkerShareUrl(params: {
  accessToken: string;
  workerName?: string | null;
  workerSlug?: string | null;
  currentOrigin: string;
  publicBaseUrl?: string | null;
  preferToken?: boolean;
}): {
  url: string;
  isPrivateDevLink: boolean;
  usesPublicBaseUrl: boolean;
} {
  const normalizedOverride = params.publicBaseUrl
    ? normalizePublicBaseUrl(params.publicBaseUrl)
    : null;
  const fallbackOrigin = normalizePublicBaseUrl(params.currentOrigin) || 'http://localhost:3000';
  const baseOrigin = normalizedOverride || fallbackOrigin;

  const slugCandidate = !params.preferToken
    ? slugifyWorkerName(params.workerSlug || params.workerName || '')
    : '';
  const useSlug = Boolean(slugCandidate) && !RESERVED_APP_PATHS.has(slugCandidate);

  const parsed = useSlug ? new URL(`/${slugCandidate}`, baseOrigin) : new URL('/', baseOrigin);
  if (!useSlug) {
    parsed.searchParams.set('w', params.accessToken);
  }

  return {
    url: parsed.toString(),
    isPrivateDevLink: isPrivateDevPreviewHost(parsed.hostname),
    usesPublicBaseUrl: Boolean(normalizedOverride),
  };
}
