'use client';

import Link from 'next/link';
import { Suspense, useCallback, useEffect, useState } from 'react';
import { useSearchParams } from 'next/navigation';
import { FcGoogle } from 'react-icons/fc';
import {
  FiAlertCircle,
  FiClock,
  FiLoader,
  FiMonitor,
  FiMoon,
  FiRefreshCw,
  FiShield,
  FiSun,
  FiXCircle,
} from 'react-icons/fi';
import { SignInReleasePath } from '@/components/SignInReleasePath';
import { useTheme } from '@/components/ThemeProvider';
import type { ThemePref } from '@/components/ThemeProvider';
import {
  ApiError,
  createFixtureSession,
  getSession,
  startGoogleSignIn,
} from '@/lib/api';
import { sanitizeReturnPath } from '@/lib/safe-next';

type SessionStatus = 'loading' | 'ready' | 'unconfigured' | 'error';

const THEME_OPTIONS: ReadonlyArray<{ value: ThemePref; label: string; Icon: typeof FiSun }> = [
  { value: 'light', label: 'Light theme', Icon: FiSun },
  { value: 'dark', label: 'Dark theme', Icon: FiMoon },
  { value: 'system', label: 'System theme', Icon: FiMonitor },
];

const CANCELLED_ERRORS = new Set(['access_denied', 'user_cancelled', 'consent_required']);

function ThemeSwitcher({ surface }: { surface: 'paper' | 'navy' }) {
  const { pref, setPref } = useTheme();
  const isNavy = surface === 'navy';

  return (
    <div
      role="group"
      aria-label="Appearance"
      className={`inline-flex items-center rounded-lg border p-0.5 ${
        isNavy
          ? 'border-[rgba(245,243,237,0.18)] bg-[rgba(245,243,237,0.06)]'
          : 'border-[var(--line)] bg-[var(--well)]'
      }`}
    >
      {THEME_OPTIONS.map(({ value, label, Icon }) => {
        const active = pref === value;
        return (
          <button
            key={value}
            type="button"
            aria-label={label}
            aria-pressed={active}
            title={label}
            onClick={() => setPref(value)}
            className={`inline-flex h-11 w-11 items-center justify-center rounded-md transition-colors ${
              isNavy
                ? active
                  ? 'bg-[#E9B949] text-[#172B49]'
                  : 'text-[#CBD7E8] hover:bg-[rgba(245,243,237,0.10)] hover:text-[#F5F3ED]'
                : active
                  ? 'bg-[var(--sheet)] text-[var(--ink)] shadow-sm'
                  : 'text-[var(--ink-2)] hover:text-[var(--ink)]'
            }`}
          >
            <Icon className="h-4 w-4" aria-hidden="true" />
          </button>
        );
      })}
    </div>
  );
}

function SignInExperience() {
  const params = useSearchParams();
  const state = params.get('state');
  const oauthError = params.get('error');
  const rawNext = params.get('next');
  const safeNext = sanitizeReturnPath(rawNext, '/services');

  // Strict allowlist mapping: never reflect raw query error strings into the DOM.
  const isDenied = state === 'denied' || oauthError === 'not_a_member';
  const isCancelled = Boolean(oauthError && CANCELLED_ERRORS.has(oauthError));
  const isExpired = state === 'expired' && !isDenied && !isCancelled;
  const isOAuthServiceError = Boolean(oauthError && !isDenied && !isCancelled);

  const [sessionStatus, setSessionStatus] = useState<SessionStatus>('loading');
  const [busy, setBusy] = useState(false);
  const [actionError, setActionError] = useState<string | null>(null);

  const checkSession = useCallback(async () => {
    setSessionStatus('loading');
    try {
      const s = await getSession();
      setSessionStatus(s.googleOAuthConfigured ? 'ready' : 'unconfigured');
    } catch {
      setSessionStatus('error');
    }
  }, []);

  useEffect(() => {
    void checkSession();
  }, [checkSession]);

  const handleGoogle = async () => {
    setBusy(true);
    setActionError(null);
    try {
      const callbackURL = `${window.location.origin}${safeNext}`;
      const errorCallbackURL = `${window.location.origin}/sign-in`;
      const res = await startGoogleSignIn(callbackURL, errorCallbackURL);
      if (res.url) {
        window.location.assign(res.url);
        // Keep busy=true during browser navigation to prevent duplicate OAuth starts.
        return;
      }
      setActionError('Unable to reach Google sign-in right now. Please try again.');
      setBusy(false);
    } catch {
      setActionError('Could not start Google sign-in. Please check your connection and try again.');
      setBusy(false);
    }
  };

  const handleFixtureLogin = async (email: string) => {
    setBusy(true);
    setActionError(null);
    try {
      await createFixtureSession(email);
      window.location.assign(safeNext);
    } catch (err) {
      setActionError(
        err instanceof ApiError && err.status === 403
          ? 'Access denied: this account does not have an authorized Launchpad role.'
          : 'Local fixture sign-in failed. Please try again.'
      );
      setBusy(false);
    }
  };

  const showServiceFailure = sessionStatus === 'error' || isOAuthServiceError;
  const headingText = isDenied
    ? 'Access required'
    : isCancelled
      ? 'Sign-in cancelled'
      : isExpired
        ? 'Session expired'
        : showServiceFailure
          ? 'Sign-in unavailable'
          : 'Sign in to Launchpad';

  const leadText = isDenied
    ? 'Sign in with a different authorized officer account to continue.'
    : isCancelled
      ? 'No changes were made. Try again whenever you are ready.'
      : isExpired
        ? 'Sign in again to pick up where you left off.'
        : showServiceFailure
          ? 'Please wait a moment and try connecting again.'
          : 'Use your @dlsu.edu.ph Google account to view services, manage release requests, and review deployments.';

  return (
    <div className="min-h-svh bg-[var(--canvas)] text-[var(--ink)] lg:grid lg:grid-cols-[minmax(0,1.22fr)_minmax(420px,0.78fr)]">
      <a className="skip" href="#sign-in-main">
        Skip to sign in
      </a>

      {/* Compact mobile/tablet brand header (sign-in stays immediately above the fold) */}
      <header className="lp-auth-stage border-b px-5 py-4 lg:hidden">
        <div className="flex items-center justify-between gap-3">
          <img
            src="/brand/launchpad-wordmark-ivory.svg"
            alt="LSCS Launchpad"
            className="h-[22px] w-auto shrink-0"
          />
          <ThemeSwitcher surface="navy" />
        </div>
        <p className="mt-3 max-w-[42ch] text-[14px] leading-[1.45] text-[#CBD7E8]">
          From idea to deployment, with clear ownership for the LSCS Technology Division.
        </p>
      </header>

      {/* Desktop committed Apollo Midnight Navy stage */}
      <aside
        aria-label="About LSCS Launchpad"
        className="lp-auth-stage hidden min-h-svh flex-col justify-between border-r px-12 py-10 xl:px-16 lg:flex"
      >
        <div className="flex items-center justify-between gap-4">
          <img
            src="/brand/launchpad-wordmark-ivory.svg"
            alt="LSCS Launchpad"
            className="h-[26px] w-auto shrink-0"
          />
          <span className="text-[13px] font-medium text-[#CBD7E8]">
            LSCS Technology Division
          </span>
        </div>

        <div className="my-auto max-w-[600px] py-12">
          <h2 className="text-balance text-[clamp(2rem,3vw,2.75rem)] font-bold leading-[1.08] tracking-[-0.03em] text-[#F5F3ED]">
            From idea to deployment, with clear ownership.
          </h2>
          <p className="mt-5 max-w-[48ch] text-[15.5px] leading-[1.6] text-[#CBD7E8]">
            The internal developer platform for LSCS Technology Division officers to discover services, request deployments, conduct independent peer reviews, and verify releases.
          </p>

          <div className="mt-10">
            <SignInReleasePath variant="stage" />
          </div>
        </div>

        <div className="flex items-center justify-between gap-4 border-t border-[rgba(245,243,237,0.12)] pt-5 text-[12.5px] text-[#CBD7E8]">
          <span>La Salle Computer Society</span>
          <span>Systems &amp; Infrastructure</span>
        </div>
      </aside>

      {/* Right Control Paper authentication workspace */}
      <div className="flex min-h-[calc(100svh-104px)] flex-col bg-[var(--canvas)] lg:min-h-svh">
        <div className="hidden items-center justify-end px-8 pt-6 lg:flex">
          <ThemeSwitcher surface="paper" />
        </div>

        <div className="flex flex-1 flex-col items-center justify-start px-5 py-8 sm:px-8 lg:justify-center lg:px-12 lg:py-10">
          <main
            id="sign-in-main"
            tabIndex={-1}
            data-safe-next={safeNext}
            className="w-full max-w-[392px] outline-none"
          >
            <h1 className="text-balance text-[28px] font-bold leading-[1.15] tracking-[-0.025em] text-[var(--ink)]">
              {headingText}
            </h1>
            <p className="mt-2.5 text-[14.5px] leading-[1.55] text-[var(--ink-2)]">
              {leadText}
            </p>

            {/* Status / error feedback banners (allowlisted copy only) */}
            {isDenied && (
              <div
                role="alert"
                className="mt-5 flex items-start gap-3 rounded-lg border border-[var(--danger-ink)]/30 bg-[var(--danger-bg)] px-4 py-3.5 text-[13.5px] leading-[1.5] text-[var(--danger-ink)]"
              >
                <FiShield className="mt-0.5 h-4 w-4 shrink-0" aria-hidden="true" />
                <div>
                  Launchpad requires an authorized <span className="font-semibold">@dlsu.edu.ph</span> officer role. Standard organization membership alone does not grant access.
                </div>
              </div>
            )}

            {isCancelled && (
              <div
                role="status"
                aria-live="polite"
                className="mt-5 flex items-start gap-3 rounded-lg border border-[var(--line-strong)]/40 bg-[var(--well)] px-4 py-3.5 text-[13.5px] leading-[1.5] text-[var(--ink)]"
              >
                <FiXCircle className="mt-0.5 h-4 w-4 shrink-0 text-[var(--ink-2)]" aria-hidden="true" />
                <div>Google sign-in was cancelled before completing verification.</div>
              </div>
            )}

            {isExpired && (
              <div
                role="status"
                aria-live="polite"
                className="mt-5 flex items-start gap-3 rounded-lg border border-[var(--attn-ink)]/35 bg-[var(--attn-bg)] px-4 py-3.5 text-[13.5px] leading-[1.5] text-[var(--attn-ink)]"
              >
                <FiClock className="mt-0.5 h-4 w-4 shrink-0" aria-hidden="true" />
                <div>Your previous session expired. Sign in again to continue.</div>
              </div>
            )}

            {showServiceFailure && (
              <div
                role="alert"
                className="mt-5 flex items-start gap-3 rounded-lg border border-[var(--danger-ink)]/30 bg-[var(--danger-bg)] px-4 py-3.5 text-[13.5px] leading-[1.5] text-[var(--danger-ink)]"
              >
                <FiAlertCircle className="mt-0.5 h-4 w-4 shrink-0" aria-hidden="true" />
                <div>
                  We could not complete your request with the authentication service. Your account has not been modified.
                </div>
              </div>
            )}

            {/* Primary action area */}
            <div className="mt-6">
              {sessionStatus === 'error' ? (
                <button
                  type="button"
                  onClick={() => void checkSession()}
                  className="lp-btn-primary inline-flex min-h-12 w-full items-center justify-center gap-2.5 rounded-lg px-4 text-[14px] font-semibold transition-colors"
                >
                  <FiRefreshCw className="h-4 w-4 shrink-0" aria-hidden="true" />
                  <span>Retry connection</span>
                </button>
              ) : sessionStatus === 'unconfigured' ? (
                <div className="rounded-lg border border-[var(--line)] bg-[var(--sheet)] px-4 py-3.5 text-[13.5px] leading-[1.5] text-[var(--ink-2)]">
                  <div className="flex items-center gap-2 font-semibold text-[var(--ink)]">
                    <FcGoogle className="h-4 w-4 shrink-0" aria-hidden="true" />
                    <span>Google sign-in is not configured</span>
                  </div>
                  <p className="mt-1.5 text-[13px] text-[var(--ink-3)]">
                    This environment does not have Google sign-in credentials enabled yet.
                  </p>
                </div>
              ) : (
                <button
                  type="button"
                  disabled={busy || sessionStatus === 'loading'}
                  onClick={() => void handleGoogle()}
                  className="lp-google-btn inline-flex min-h-12 w-full cursor-pointer items-center justify-center gap-3 px-4 text-[14.5px] font-semibold"
                >
                  {busy ? (
                    <>
                      <FiLoader className="h-[18px] w-[18px] shrink-0 motion-safe:animate-spin" aria-hidden="true" />
                      <span>Redirecting to Google…</span>
                    </>
                  ) : (
                    <>
                      <FcGoogle className="h-[18px] w-[18px] shrink-0" aria-hidden="true" />
                      <span>
                        {isDenied ? 'Try another Google account' : 'Continue with Google'}
                      </span>
                    </>
                  )}
                </button>
              )}

              <div aria-live="polite" className="sr-only">
                {busy ? 'Redirecting to Google sign-in.' : ''}
              </div>

              {(isDenied || isCancelled || isOAuthServiceError) && (
                <div className="mt-3 text-center">
                  <Link
                    href="/sign-in"
                    className="inline-flex min-h-11 items-center justify-center px-3 text-[13.5px] font-medium text-[var(--ink-2)] underline hover:text-[var(--ink)]"
                  >
                    Back to sign in
                  </Link>
                </div>
              )}
            </div>

            {actionError && (
              <div
                role="alert"
                className="mt-4 flex items-start gap-2.5 rounded-lg border border-[var(--danger-ink)]/30 bg-[var(--danger-bg)] px-3.5 py-3 text-[13px] leading-[1.45] text-[var(--danger-ink)]"
              >
                <FiAlertCircle className="mt-0.5 h-4 w-4 shrink-0" aria-hidden="true" />
                <span>{actionError}</span>
              </div>
            )}

            {/* Discreet local fixture sign-in ONLY for explicit local dev/E2E builds */}
            {process.env.NEXT_PUBLIC_ENABLE_FIXTURE_AUTH === 'true' && (
              <div className="mt-7 border-t border-[var(--line)] pt-5">
                <p className="text-[12.5px] font-semibold text-[var(--ink-2)]">
                  Local development sign-in
                </p>
                <p className="mt-1 text-[12px] text-[var(--ink-3)]">
                  Synthetic accounts enabled only for local testing.
                </p>
                <div className="mt-3 flex flex-col gap-2">
                  {[
                    { email: 'alice.requester@dlsu.edu.ph', label: 'Alice Requester', role: 'Requester' },
                    { email: 'bob.reviewer@dlsu.edu.ph', label: 'Bob Reviewer', role: 'Reviewer' },
                  ].map((p) => (
                    <button
                      key={p.email}
                      type="button"
                      disabled={busy}
                      onClick={() => void handleFixtureLogin(p.email)}
                      className="lp-btn-primary inline-flex min-h-11 w-full cursor-pointer items-center justify-center rounded-md px-4 text-[13px] font-semibold disabled:opacity-50"
                    >
                      Sign in as {p.label} ({p.role})
                    </button>
                  ))}
                  <button
                    type="button"
                    disabled={busy}
                    onClick={() => void handleFixtureLogin('member.only@dlsu.edu.ph')}
                    className="inline-flex min-h-11 w-full cursor-pointer items-center justify-center rounded-md border border-[var(--line-strong)] bg-[var(--sheet)] px-4 text-[13px] font-medium text-[var(--ink)] hover:bg-[var(--hover)] disabled:opacity-50"
                  >
                    Test denied user (no Launchpad role)
                  </button>
                </div>
              </div>
            )}

            {/* Quiet institutional access & recovery note */}
            <div className="mt-7 border-t border-[var(--line)] pt-5 text-[13px] leading-[1.55] text-[var(--ink-3)]">
              <p>
                Access is limited to authorized 41st LSCS Technology Division officers using a{' '}
                <span className="font-medium text-[var(--ink-2)]">@dlsu.edu.ph</span> email.
              </p>
              <p className="mt-2">
                Need access? Contact the VP for Systems &amp; Infrastructure with your university email.
              </p>
            </div>
          </main>

          {/* Mobile/tablet workflow overview placed below sign-in */}
          <div className="mt-10 w-full max-w-[392px] border-t border-[var(--line)] pt-8 lg:hidden">
            <SignInReleasePath variant="compact" />
          </div>
        </div>

        <footer className="mt-auto border-t border-[var(--line)] px-5 py-4 text-[12px] text-[var(--ink-3)] sm:px-8 lg:hidden">
          <div className="mx-auto flex max-w-[392px] flex-wrap items-center justify-between gap-2">
            <span>La Salle Computer Society</span>
            <span>Systems &amp; Infrastructure</span>
          </div>
        </footer>
      </div>
    </div>
  );
}

export default function SignInPage() {
  return (
    <Suspense
      fallback={
        <div className="flex min-h-svh items-center justify-center bg-[var(--canvas)] p-8 text-[14px] text-[var(--ink-2)]">
          Loading Launchpad sign-in…
        </div>
      }
    >
      <SignInExperience />
    </Suspense>
  );
}
