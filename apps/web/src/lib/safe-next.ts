const CONTROL_CHAR_RE = /[\u0000-\u001f\u007f]/;
const SCHEME_PREFIX_RE = /^[a-zA-Z][a-zA-Z0-9+.-]*:/;
const DUMMY_ORIGIN = 'http://launchpad.local';

/**
 * Browser-safe copy of packages/shared/src/paths.ts (avoids node:crypto in client bundles).
 * Parity is enforced by apps/api/tests/session-and-auth.test.ts.
 */
export function sanitizeReturnPath(raw: string | null | undefined, fallback = '/services'): string {
  const safeFallback = fallback.startsWith('/') && !fallback.startsWith('//') ? fallback : '/services';
  if (typeof raw !== 'string') return safeFallback;

  const trimmed = raw.trim();
  if (!trimmed || CONTROL_CHAR_RE.test(trimmed)) return safeFallback;
  if (!trimmed.startsWith('/') || trimmed.startsWith('//') || trimmed.startsWith('/\\')) {
    return safeFallback;
  }
  if (trimmed.includes('\\') || SCHEME_PREFIX_RE.test(trimmed)) {
    return safeFallback;
  }

  let decoded: string;
  try {
    decoded = decodeURIComponent(trimmed);
  } catch {
    return safeFallback;
  }
  if (
    CONTROL_CHAR_RE.test(decoded) ||
    decoded.includes('\\') ||
    decoded.startsWith('//') ||
    decoded.startsWith('/\\') ||
    SCHEME_PREFIX_RE.test(decoded)
  ) {
    return safeFallback;
  }

  try {
    const parsed = new URL(trimmed, DUMMY_ORIGIN);
    if (parsed.origin !== DUMMY_ORIGIN) return safeFallback;
    if (!parsed.pathname.startsWith('/') || parsed.pathname.startsWith('//')) return safeFallback;
    return `${parsed.pathname}${parsed.search}${parsed.hash}`;
  } catch {
    return safeFallback;
  }
}
