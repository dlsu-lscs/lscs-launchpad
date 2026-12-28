import Link from 'next/link';

export default function NotFound() {
  return (
    <main className="mx-auto max-w-md px-5 py-20">
      <div className="lp-sheet p-6">
        <h1 className="text-[20px] font-bold text-[var(--ink)]">Page not found</h1>
        <p className="mt-2 text-[13.5px] text-[var(--ink-2)]">
          This route does not exist in Launchpad.
        </p>
        <Link
          href="/services"
          className="mt-5 inline-flex min-h-10 items-center rounded-md border border-[var(--line-strong)] px-4 text-[13px] font-semibold hover:bg-[var(--hover)]"
        >
          Back to Services
        </Link>
      </div>
    </main>
  );
}
