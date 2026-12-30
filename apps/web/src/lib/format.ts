/**
 * Formats ISO timestamps for compact scannable UI rows while preserving full ISO in title attributes.
 */
export function formatShortTimestamp(iso: string): string {
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return iso;
  return new Intl.DateTimeFormat(undefined, {
    month: 'short',
    day: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
  }).format(date);
}

/**
 * Formats a compact time-only or date+time string for audit timeline rows.
 */
export function formatTimelineTimestamp(iso: string): string {
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return iso;
  return new Intl.DateTimeFormat(undefined, {
    month: 'short',
    day: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit',
  }).format(date);
}

export function isValidCommitSha(value: string): boolean {
  return /^[0-9a-f]{40}$/i.test(value.trim());
}

export function isValidArtifactDigest(value: string): boolean {
  return /^sha256:[0-9a-f]{64}$/i.test(value.trim());
}
