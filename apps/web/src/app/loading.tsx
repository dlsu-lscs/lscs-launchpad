export default function Loading() {
  return (
    <div className="mx-auto w-full max-w-[1120px] px-4 py-10 md:px-6" role="status" aria-live="polite">
      <span className="sr-only">Loading…</span>
      <div className="h-7 w-40 rounded bg-[var(--well)]" />
      <div className="mt-2 h-4 w-72 rounded bg-[var(--well)]" />
      <div className="mt-6 h-px bg-[var(--line)]" />
      <div className="mt-4 space-y-3">
        <div className="h-14 rounded bg-[var(--well)]" />
        <div className="h-14 rounded bg-[var(--well)]" />
      </div>
    </div>
  );
}
