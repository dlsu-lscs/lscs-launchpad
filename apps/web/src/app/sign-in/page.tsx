'use client';

import Link from 'next/link';
import { Suspense, useEffect, useState } from 'react';
import { useSearchParams } from 'next/navigation';
import { FcGoogle } from 'react-icons/fc';
import { FiAlertCircle, FiClock, FiShield } from 'react-icons/fi';
import {
  ApiError,
  createFixtureSession,
  getSession,
  startGoogleSignIn,
} from '@/lib/api';
import { sanitizeReturnPath } from '@/lib/safe-next';

function SignInCard() {
  const params = useSearchParams();
  const state = params.get('state');
  const oauthError = params.get('error');
  const rawNext = params.get('next');
  const safeNext = sanitizeReturnPath(rawNext, '/services');

  const [googleReady, setGoogleReady] = useState<boolean | null>(null);
  const [busy, setBusy] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  useEffect(() => {
    getSession()
      .then((s) => setGoogleReady(s.googleOAuthConfigured))
      .catch(() => setGoogleReady(false));
  }, []);

  const handleGoogle = async () => {
    setBusy(true);
    setErrorMsg(null);
    try {
      const callbackURL = `${window.location.origin}${safeNext}`;
      const res = await startGoogleSignIn(callbackURL);
      if (res.url) {
        window.location.assign(res.url);
        return;
      }
      setErrorMsg('Google OAuth did not return a redirect URL.');
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Could not initiate Google sign-in.');
    } finally {
      setBusy(false);
    }
  };

  const handleFixtureLogin = async (email: string) => {
    setBusy(true);
    setErrorMsg(null);
    try {
      await createFixtureSession(email);
      window.location.assign(safeNext);
    } catch (err) {
      setErrorMsg(err instanceof ApiError ? `${err.code}: ${err.message}` : 'Fixture sign-in failed.');
      setBusy(false);
    }
  };

  return (
    <div className="flex min-h-svh flex-col bg-[var(--canvas)] text-[var(--ink)]">
      <main className="flex flex-1 items-center justify-center px-5 py-10">
        <div className="lp-sheet w-full max-w-[420px] p-7">
          <div className="mb-5 flex flex-wrap items-center justify-between gap-3">
            <img
              src="/brand/launchpad-wordmark-navy.svg"
              alt="LSCS Launchpad"
              className="lp-mark-light h-[22px] w-auto"
            />
            <img
              src="/brand/launchpad-wordmark-ivory.svg"
              alt="LSCS Launchpad"
              className="lp-mark-dark h-[22px] w-auto"
            />
            <span className="rounded border border-[var(--line)] bg-[var(--well)] px-2 py-1 text-[11px] font-semibold text-[var(--ink-2)]">
              Better Auth
            </span>
          </div>

          {state === 'denied' || oauthError === 'not_a_member' ? (
            <>
              <h1 className="text-[22px] font-bold tracking-tight text-[var(--ink)]">Access required</h1>
              <div
                role="alert"
                className="mt-3 flex items-start gap-2.5 rounded-md border border-[var(--danger-ink)]/30 bg-[var(--danger-bg)] p-3 text-[13px] text-[var(--danger-ink)]"
              >
                <FiShield className="mt-0.5 h-4 w-4 shrink-0" aria-hidden="true" />
                <div>
                  <strong>Launchpad access denied (403).</strong> Active LSCS Core membership alone is not sufficient; a Launchpad role is required.
                </div>
              </div>
              <div className="mt-5 flex flex-col gap-2.5">
                <Link
                  href="/sign-in"
                  className="lp-btn-primary inline-flex min-h-11 w-full items-center justify-center rounded-md px-4 text-[13.5px] font-semibold"
                >
                  Sign in with another account
                </Link>
              </div>
              <p className="mt-4 border-t border-[var(--line)] pt-3.5 text-[12px] text-[var(--ink-3)]">
                Need access? Contact SysFra (VP for Systems &amp; Infrastructure) with your @dlsu.edu.ph email.
              </p>
            </>
          ) : (
            <>
              <h1 className="text-[22px] font-bold tracking-tight text-[var(--ink)]">
                {state === 'expired' ? 'Session expired' : 'Sign in to Launchpad'}
              </h1>

              {state === 'expired' && (
                <>
                  <div
                    role="status"
                    className="mt-3 flex items-start gap-2.5 rounded-md border border-[var(--attn-ink)]/30 bg-[var(--attn-bg)] p-3 text-[13px] text-[var(--attn-ink)]"
                  >
                    <FiClock className="mt-0.5 h-4 w-4 shrink-0" aria-hidden="true" />
                    <div>
                      <strong>Sign in again to continue (401).</strong> Your return destination is validated and preserved.
                    </div>
                  </div>
                  <div className="mt-3 rounded-md border border-[var(--line)] bg-[var(--well)] p-3 text-[12.5px]">
                    <div className="font-semibold text-[var(--ink)]">Return destination</div>
                    <div className="mono break-all text-[var(--ink-2)]" data-testid="safe-next-value">
                      {safeNext}
                    </div>
                    <div className="text-[var(--ink-3)]">Validated relative internal path only (OWASP).</div>
                  </div>
                </>
              )}

              {oauthError && oauthError !== 'not_a_member' && (
                <div
                  role="alert"
                  className="mt-3 flex items-start gap-2.5 rounded-md border border-[var(--danger-ink)]/30 bg-[var(--danger-bg)] p-3 text-[13px] text-[var(--danger-ink)]"
                >
                  <FiAlertCircle className="mt-0.5 h-4 w-4 shrink-0" aria-hidden="true" />
                  <div>Sign-in failed ({oauthError}). Please try again.</div>
                </div>
              )}

              {state !== 'expired' && (
                <p className="mt-2 text-[13.5px] text-[var(--ink-2)]">
                  Internal developer platform for authorized 41st LSCS Technology Division officers. Sign in with your @dlsu.edu.ph Google account.
                </p>
              )}

              {googleReady ? (
                <button
                  type="button"
                  disabled={busy}
                  onClick={() => void handleGoogle()}
                  className="mt-5 inline-flex min-h-11 w-full items-center justify-center gap-2 rounded-md border border-[var(--line-strong)] bg-[var(--sheet)] px-4 text-[13.5px] font-semibold text-[var(--ink)] hover:bg-[var(--hover)] disabled:opacity-50"
                >
                  <FcGoogle className="h-[17px] w-[17px]" aria-hidden="true" />
                  Continue with Google
                </button>
              ) : (
                <div className="mt-5 rounded-md border border-[var(--line)] bg-[var(--well)] p-3 text-[12.5px] text-[var(--ink-2)]">
                  <div className="inline-flex items-center gap-2 font-semibold text-[var(--ink)]">
                    <FcGoogle className="h-4 w-4" aria-hidden="true" />
                    Google OAuth awaiting credentials
                  </div>
                  <p className="mt-1 text-[12px] text-[var(--ink-3)]">
                    Live Google OAuth credentials are not configured on this instance yet.
                  </p>
                  <Link
                    href={safeNext}
                    data-testid="safe-next-link"
                    className="mt-2 inline-block text-[12px] font-medium text-[var(--ink)] underline"
                  >
                    Destination link ({safeNext})
                  </Link>
                </div>
              )}

              {process.env.NEXT_PUBLIC_ENABLE_FIXTURE_AUTH === 'true' && (
                <div className="mt-5 border-t border-[var(--line)] pt-4">
                  <div className="text-[11.5px] font-semibold uppercase tracking-wider text-[var(--ink-3)]">
                    Local nonprod fixture sign-in
                  </div>
                  <p className="mt-1 text-[12px] text-[var(--ink-3)]">
                    Mints a real Better Auth PostgreSQL session for local testing. Disabled in production builds.
                  </p>
                  <div className="mt-2.5 flex flex-col gap-2">
                    {[
                      { email: 'alice.requester@dlsu.edu.ph', label: 'Alice Requester', role: 'Requester' },
                      { email: 'bob.reviewer@dlsu.edu.ph', label: 'Bob Reviewer', role: 'Reviewer' },
                    ].map((p) => (
                      <button
                        key={p.email}
                        type="button"
                        disabled={busy}
                        onClick={() => void handleFixtureLogin(p.email)}
                        className="lp-btn-primary inline-flex min-h-11 w-full items-center justify-center rounded-md px-4 text-[13px] font-semibold disabled:opacity-50"
                      >
                        Sign in as {p.label} ({p.role})
                      </button>
                    ))}
                    <button
                      type="button"
                      disabled={busy}
                      onClick={() => void handleFixtureLogin('member.only@dlsu.edu.ph')}
                      className="inline-flex min-h-11 w-full items-center justify-center rounded-md border border-[var(--line-strong)] bg-[var(--sheet)] px-4 text-[13px] font-medium text-[var(--ink)] hover:bg-[var(--hover)] disabled:opacity-50"
                    >
                      Test denied user (Core member only · 403)
                    </button>
                  </div>
                </div>
              )}

              {errorMsg && (
                <div
                  role="alert"
                  className="mt-3 rounded-md border border-[var(--danger-ink)]/30 bg-[var(--danger-bg)] px-3 py-2 text-[12.5px] text-[var(--danger-ink)]"
                >
                  {errorMsg}
                </div>
              )}

              <p className="mt-4 border-t border-[var(--line)] pt-3.5 text-[12px] text-[var(--ink-3)]">
                Membership is verified server-side via LSCS Core v3; deployment roles and approvals are enforced separately by Launchpad.
              </p>
            </>
          )}
        </div>
      </main>
      <footer className="mx-auto flex w-full max-w-[1120px] flex-wrap items-center justify-between gap-2 border-t border-[var(--line)] px-5 py-4 text-[12px] text-[var(--ink-3)]">
        <span>LSCS Launchpad · From idea to deployment</span>
        <span>Better Auth PostgreSQL sessions — live OAuth awaits F01 / Core v3 cutover.</span>
      </footer>
    </div>
  );
}

export default function SignInPage() {
  return (
    <Suspense fallback={<div className="p-8 text-[13.5px]">Loading…</div>}>
      <SignInCard />
    </Suspense>
  );
}
