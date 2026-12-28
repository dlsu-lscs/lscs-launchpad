'use client';

export default function ErrorPage({
  error,
  reset,
}: {
  error: Error & { digest?: string };
  reset: () => void;
}) {
  return (
    <main className="mx-auto max-w-md px-5 py-20">
      <div className="lp-sheet p-6" role="alert">
        <h1 className="text-[20px] font-bold text-[var(--ink)]">Something went wrong</h1>
        <p className="mt-2 text-[13.5px] text-[var(--ink-2)]">
          {error.message || 'An unexpected error occurred while loading this page.'}
        </p>
        <button
          type="button"
          onClick={reset}
          className="mt-5 inline-flex min-h-10 items-center rounded-md border border-[var(--line-strong)] bg-[var(--sheet)] px-4 text-[13px] font-semibold hover:bg-[var(--hover)]"
        >
          Try again
        </button>
      </div>
    </main>
  );
}
