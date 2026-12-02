import type { IncomingHttpHeaders } from 'node:http';

const VALID_PROTOCOLS = new Set(['http:', 'https:']);
const SAFE_HOST_PATTERN = /^[a-zA-Z0-9.-]+(?::\d{1,5})?$/;
const AI_STUDIO_PREVIEW_HOST_RE = /^ais-(dev|pre)-([a-z0-9-]+)\.([a-z0-9.-]+\.run\.app)$/i;

export function normalizeOrigin(raw: string | undefined): string | null {
  const trimmed = (raw ?? '').trim();
  if (!trimmed || trimmed === '*') return null;
  try {
    const parsed = new URL(trimmed);
    if (!VALID_PROTOCOLS.has(parsed.protocol)) {
      return null;
    }
    if (parsed.username || parsed.password) {
      return null;
    }
    return parsed.origin;
  } catch {
    return null;
  }
}

export function parseAllowedOrigins(rawInputs: Array<string | undefined>): Set<string> {
  const allowed = new Set<string>();
  for (const input of rawInputs) {
    if (!input) continue;
    const parts = input.split(/[\s,]+/);
    for (const part of parts) {
      const normalized = normalizeOrigin(part);
      if (normalized) {
        allowed.add(normalized);
      }
    }
  }
  return allowed;
}

export interface BuildAllowedOriginsInput {
  allowedOriginsEnv?: string;
  appUrlEnv?: string;
  isProd: boolean;
}

export function buildAllowedOrigins(input: BuildAllowedOriginsInput): Set<string> {
  const allowed = parseAllowedOrigins([input.allowedOriginsEnv, input.appUrlEnv]);

  if (!input.isProd) {
    const appOrigin = normalizeOrigin(input.appUrlEnv);
    if (appOrigin) {
      try {
        const parsed = new URL(appOrigin);
        const match = parsed.hostname.match(AI_STUDIO_PREVIEW_HOST_RE);
        if (match) {
          const siblingKind = match[1].toLowerCase() === 'dev' ? 'pre' : 'dev';
          allowed.add(`https://ais-${siblingKind}-${match[2]}.${match[3]}`);
        }
      } catch {
        // Ignore invalid APP_URL
      }
    }

    allowed.add('http://localhost:3000');
    allowed.add('http://127.0.0.1:3000');
    allowed.add('http://localhost:5173');
    allowed.add('http://127.0.0.1:5173');
  }

  return allowed;
}

function firstHeaderValue(value: string | string[] | undefined): string {
  const raw = Array.isArray(value) ? value[0] : value;
  return (raw ?? '').split(',')[0]?.trim() ?? '';
}

export function resolveRequestOrigin(
  headers: IncomingHttpHeaders,
  fallbackProtocol = 'http',
): string | null {
  const forwardedProto = firstHeaderValue(headers['x-forwarded-proto']).toLowerCase();
  const proto =
    forwardedProto === 'https' || forwardedProto === 'http'
      ? forwardedProto
      : fallbackProtocol === 'https'
        ? 'https'
        : 'http';

  const rawHost =
    firstHeaderValue(headers['x-forwarded-host']) || firstHeaderValue(headers.host);
  if (!rawHost || !SAFE_HOST_PATTERN.test(rawHost)) {
    return null;
  }

  return normalizeOrigin(`${proto}://${rawHost}`);
}

export interface OriginCheckOptions {
  allowedOrigins: Set<string>;
  requestOrigin: string | null;
  requireOriginHeader: boolean;
}

export interface OriginCheckResult {
  allowed: boolean;
  normalizedOrigin: string | null;
}

export function checkOriginAccess(
  originHeader: string | string[] | undefined,
  options: OriginCheckOptions,
): OriginCheckResult {
  const rawOrigin = Array.isArray(originHeader) ? originHeader[0] : originHeader;
  if (!rawOrigin || !rawOrigin.trim()) {
    return {
      allowed: !options.requireOriginHeader,
      normalizedOrigin: null,
    };
  }

  const normalizedOrigin = normalizeOrigin(rawOrigin);
  if (!normalizedOrigin) {
    return { allowed: false, normalizedOrigin: null };
  }

  if (options.requestOrigin && normalizedOrigin === options.requestOrigin) {
    return { allowed: true, normalizedOrigin };
  }

  if (options.allowedOrigins.has(normalizedOrigin)) {
    return { allowed: true, normalizedOrigin };
  }

  return { allowed: false, normalizedOrigin: null };
}
