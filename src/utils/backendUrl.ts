interface BackendUrlEnv {
  DEV?: boolean;
  VITE_API_BASE_URL?: string;
  VITE_WS_BASE_URL?: string;
}

interface LocationLike {
  protocol: string;
  host: string;
}

const VALID_HTTP_PROTOCOLS = new Set(['http:', 'https:']);
const VALID_WS_PROTOCOLS = new Set(['ws:', 'wss:', 'http:', 'https:']);

export function normalizeHttpBaseUrl(raw: string | undefined): string {
  const trimmed = (raw ?? '').trim();
  if (!trimmed) return '';
  try {
    const parsed = new URL(trimmed);
    if (!VALID_HTTP_PROTOCOLS.has(parsed.protocol)) {
      return '';
    }
    if (parsed.username || parsed.password) {
      return '';
    }
    const cleanPath = parsed.pathname.replace(/\/+$/, '');
    return `${parsed.origin}${cleanPath}`;
  } catch {
    return '';
  }
}

export function normalizeWsBaseUrl(raw: string | undefined): string {
  const trimmed = (raw ?? '').trim();
  if (!trimmed) return '';
  try {
    const parsed = new URL(trimmed);
    if (!VALID_WS_PROTOCOLS.has(parsed.protocol)) {
      return '';
    }
    if (parsed.username || parsed.password) {
      return '';
    }
    const wsProtocol =
      parsed.protocol === 'https:' || parsed.protocol === 'wss:' ? 'wss:' : 'ws:';
    const cleanPath = parsed.pathname.replace(/\/+$/, '');
    return `${wsProtocol}//${parsed.host}${cleanPath}`;
  } catch {
    return '';
  }
}

function normalizePath(path: string): string {
  return path.startsWith('/') ? path : `/${path}`;
}

export function resolveApiUrl(path: string, env: BackendUrlEnv): string {
  const normalizedPath = normalizePath(path);
  if (env.DEV) {
    return normalizedPath;
  }
  const apiBase = normalizeHttpBaseUrl(env.VITE_API_BASE_URL);
  return apiBase ? `${apiBase}${normalizedPath}` : normalizedPath;
}

export function resolveWebSocketUrl(
  path: string,
  env: BackendUrlEnv,
  locationLike?: LocationLike,
): string {
  const normalizedPath = normalizePath(path);
  if (!env.DEV) {
    const explicitWsBase = normalizeWsBaseUrl(env.VITE_WS_BASE_URL);
    if (explicitWsBase) {
      return `${explicitWsBase}${normalizedPath}`;
    }

    const derivedWsBase = normalizeWsBaseUrl(normalizeHttpBaseUrl(env.VITE_API_BASE_URL));
    if (derivedWsBase) {
      return `${derivedWsBase}${normalizedPath}`;
    }
  }

  if (locationLike?.host) {
    const protocol = locationLike.protocol === 'https:' ? 'wss:' : 'ws:';
    return `${protocol}//${locationLike.host}${normalizedPath}`;
  }

  return normalizedPath;
}

function getViteEnv(): BackendUrlEnv {
  const metaEnv = (import.meta as ImportMeta & { env?: Record<string, unknown> }).env;
  return {
    DEV: Boolean(metaEnv?.DEV),
    VITE_API_BASE_URL:
      typeof metaEnv?.VITE_API_BASE_URL === 'string' ? metaEnv.VITE_API_BASE_URL : undefined,
    VITE_WS_BASE_URL:
      typeof metaEnv?.VITE_WS_BASE_URL === 'string' ? metaEnv.VITE_WS_BASE_URL : undefined,
  };
}

export function getApiUrl(path: string): string {
  return resolveApiUrl(path, getViteEnv());
}

export function getWebSocketUrl(path = '/ws'): string {
  const locationLike =
    typeof window !== 'undefined'
      ? { protocol: window.location.protocol, host: window.location.host }
      : undefined;
  return resolveWebSocketUrl(path, getViteEnv(), locationLike);
}
