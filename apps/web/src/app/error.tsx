'use client';

export default function ErrorPage({
  error,
  reset,
}: {
  error: Error & { digest?: string };
  reset: () => void;
}) {
  return (
    <main className="mx-auto max-w-md px-5 py-24">
      <div className="border-t-2 border-[var(--danger-ink)] bg-[var(--sheet)] p-6 shadow-sm ring-1 ring-[var(--line)]" role="alert">
        <h1 className="text-[20px] font-bold tracking-[-0.015em] text-[var(--ink)]">Something went wrong</h1>
        <p className="mt-2 text-[13.5px] text-[var(--ink-2)]">
          {error.message || 'An unexpected error occurred while loading this page.'}
        </p>
        {error.digest && (
          <p className="mono mt-2 text-[11.5px] text-[var(--ink-3)]">Ref: {error.digest}</p>
        )}
        <button
          type="button"
          onClick={reset}
          className="lp-btn-primary mt-5 inline-flex min-h-10 items-center rounded-md px-4 text-[13px] font-semibold transition-all"
        >
          Try again
        </button>
      </div>
    </main>
  );
}
