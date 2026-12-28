const CONTROL_CHAR_RE = /[\u0000-\u001f\u007f]/;
const SCHEME_PREFIX_RE = /^[a-zA-Z][a-zA-Z0-9+.-]*:/;
const DUMMY_ORIGIN = 'http://launchpad.local';

/**
 * OWASP open-redirect defense for post-authentication return paths.
 * Accepts only single-slash relative internal paths (with optional query/hash).
 * Rejects protocol-relative URLs, backslashes, schemes, control chars, and encoded origin escapes.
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
