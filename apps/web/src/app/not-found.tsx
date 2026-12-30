import Link from 'next/link';

export default function NotFound() {
  return (
    <main className="mx-auto max-w-md px-5 py-24">
      <div className="border-t-2 border-[var(--ink)] bg-[var(--sheet)] p-6 shadow-sm ring-1 ring-[var(--line)]">
        <div className="mono text-[11.5px] font-semibold uppercase tracking-[0.08em] text-[var(--ink-3)]">
          404 · Not found
        </div>
        <h1 className="mt-1.5 text-[22px] font-bold tracking-[-0.02em] text-[var(--ink)]">Page not found</h1>
        <p className="mt-2 text-[13.5px] text-[var(--ink-2)]">
          This route does not exist in Launchpad.
        </p>
        <Link
          href="/services"
          className="lp-btn-primary mt-5 inline-flex min-h-10 items-center rounded-md px-4 text-[13px] font-semibold transition-all"
        >
          Back to Services
        </Link>
      </div>
    </main>
  );
}
