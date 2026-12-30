'use client';

import Link from 'next/link';
import { Suspense, useCallback, useEffect, useRef, useState } from 'react';
import { useSearchParams } from 'next/navigation';
import { FcGoogle } from 'react-icons/fc';
import {
  FiAlertCircle,
  FiClock,
  FiLoader,
  FiMonitor,
  FiMoon,
  FiPause,
  FiPlay,
  FiRefreshCw,
  FiShield,
  FiSun,
  FiXCircle,
} from 'react-icons/fi';
import { SignalHorizonCanvas } from '@/components/SignalHorizonCanvas';
import type { SignalHorizonHandle } from '@/components/SignalHorizonCanvas';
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

function ThemeSwitcher() {
  const { pref, setPref } = useTheme();

  return (
    <div
      role="group"
      aria-label="Appearance"
      className="lp-horizon-toggle inline-flex items-center rounded-lg p-0.5"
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
            className="lp-horizon-toggle-btn inline-flex h-11 w-11 cursor-pointer items-center justify-center rounded-md"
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
  const { resolved } = useTheme();
  const horizonRef = useRef<SignalHorizonHandle | null>(null);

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
  const [motionPaused, setMotionPaused] = useState(false);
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
    horizonRef.current?.setEmphasis(true);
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
      horizonRef.current?.setEmphasis(false);
    } catch {
      setActionError('Could not start Google sign-in. Please check your connection and try again.');
      setBusy(false);
      horizonRef.current?.setEmphasis(false);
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
  const isRecoveryState = isDenied || isCancelled || isExpired || showServiceFailure;

  const heading = isDenied ? (
    'Access required.'
  ) : isCancelled ? (
    'Sign-in cancelled.'
  ) : isExpired ? (
    'Session expired.'
  ) : showServiceFailure ? (
    'Sign-in unavailable.'
  ) : (
    <>
      Software delivery,
      <br />
      in one place.
    </>
  );

  const introText = isDenied
    ? 'Use a different authorized officer account to continue.'
    : isCancelled
      ? 'No changes were made. Try again whenever you are ready.'
      : isExpired
        ? 'Sign in again to pick up where you left off.'
        : showServiceFailure
          ? 'Please wait a moment and try connecting again.'
          : 'LSCS’s internal developer platform. Discover services, request deployments, review changes, and verify releases.';

  const bindEmphasis = {
    onPointerEnter: () => horizonRef.current?.setEmphasis(true),
    onPointerLeave: () => horizonRef.current?.setEmphasis(false),
    onFocus: () => horizonRef.current?.setEmphasis(true),
    onBlur: () => horizonRef.current?.setEmphasis(false),
  };

  return (
    <div className="lp-horizon-surface flex min-h-svh flex-col">
      <a className="skip" href="#sign-in-main">
        Skip to sign in
      </a>

      <SignalHorizonCanvas
        ref={horizonRef}
        theme={resolved}
        calm={isRecoveryState}
        paused={motionPaused}
      />

      <div className="relative z-10 flex items-center justify-end gap-2 px-5 pt-4 sm:px-7 sm:pt-5">
        {!isRecoveryState && (
          <button
            type="button"
            aria-label={motionPaused ? 'Resume background motion' : 'Pause background motion'}
            aria-pressed={motionPaused}
            title={motionPaused ? 'Resume background motion' : 'Pause background motion'}
            onClick={() => setMotionPaused((p) => !p)}
            className="lp-horizon-toggle lp-horizon-toggle-btn inline-flex h-11 w-11 cursor-pointer items-center justify-center rounded-lg"
          >
            {motionPaused ? (
              <FiPlay className="h-4 w-4" aria-hidden="true" />
            ) : (
              <FiPause className="h-4 w-4" aria-hidden="true" />
            )}
          </button>
        )}
        <ThemeSwitcher />
      </div>

      <main
        id="sign-in-main"
        tabIndex={-1}
        data-safe-next={safeNext}
        className="relative z-10 mx-auto flex w-full max-w-[408px] flex-1 flex-col justify-center px-6 pb-20 pt-8 outline-none sm:max-w-[406px] sm:pb-24"
      >
        <img
          src="/brand/launchpad-wordmark-navy.svg"
          alt="LSCS Launchpad"
          width={148}
          height={33}
          className="lp-mark-light mb-9 h-auto w-[136px] sm:mb-10 sm:w-[148px]"
        />
        <img
          src="/brand/launchpad-wordmark-ivory.svg"
          alt="LSCS Launchpad"
          width={148}
          height={33}
          className="lp-mark-dark mb-9 h-auto w-[136px] sm:mb-10 sm:w-[148px]"
        />

        <h1 className="text-balance text-[34px] font-bold leading-[1.07] tracking-[-0.04em] text-[var(--horizon-ink)] sm:text-[42px]">
          {heading}
        </h1>

        <p className="mt-3.5 text-[14.5px] leading-[1.58] tracking-[-0.008em] text-[var(--horizon-muted)] sm:text-[15px]">
          {introText}
        </p>

        {/* Recovery & status notices (allowlisted copy only) */}
        {isDenied && (
          <div
            role="alert"
            className="mt-5 flex items-start gap-2.5 rounded-md border border-[var(--danger-ink)]/35 bg-[var(--danger-bg)] px-3.5 py-3 text-[13px] leading-[1.5] text-[var(--danger-ink)]"
          >
            <FiShield className="mt-0.5 h-4 w-4 shrink-0" aria-hidden="true" />
            <span>
              Launchpad requires an authorized <strong className="font-semibold">@dlsu.edu.ph</strong> officer role. Organization membership alone does not grant access.
            </span>
          </div>
        )}

        {isCancelled && (
          <div
            role="status"
            aria-live="polite"
            className="mt-5 flex items-start gap-2.5 rounded-md border border-[var(--horizon-toggle-border)] bg-[var(--horizon-toggle-bg)] px-3.5 py-3 text-[13px] leading-[1.5] text-[var(--horizon-ink)]"
          >
            <FiXCircle className="mt-0.5 h-4 w-4 shrink-0 text-[var(--horizon-muted)]" aria-hidden="true" />
            <span>Google sign-in was cancelled before verification completed.</span>
          </div>
        )}

        {isExpired && (
          <div
            role="status"
            aria-live="polite"
            className="mt-5 flex items-start gap-2.5 rounded-md border border-[var(--attn-ink)]/40 bg-[var(--attn-bg)] px-3.5 py-3 text-[13px] leading-[1.5] text-[var(--attn-ink)]"
          >
            <FiClock className="mt-0.5 h-4 w-4 shrink-0" aria-hidden="true" />
            <span>Your previous session expired.</span>
          </div>
        )}

        {showServiceFailure && (
          <div
            role="alert"
            className="mt-5 flex items-start gap-2.5 rounded-md border border-[var(--danger-ink)]/35 bg-[var(--danger-bg)] px-3.5 py-3 text-[13px] leading-[1.5] text-[var(--danger-ink)]"
          >
            <FiAlertCircle className="mt-0.5 h-4 w-4 shrink-0" aria-hidden="true" />
            <span>
              The authentication service could not complete this request. Your account has not been modified.
            </span>
          </div>
        )}

        {/* Primary authentication action */}
        <div className="mt-7">
          {sessionStatus === 'error' ? (
            <button
              type="button"
              onClick={() => void checkSession()}
              className="lp-btn-primary inline-flex min-h-12 w-full cursor-pointer items-center justify-center gap-2 rounded-md px-4 text-[14px] font-semibold transition-colors"
            >
              <FiRefreshCw className="h-4 w-4 shrink-0" aria-hidden="true" />
              <span>Retry connection</span>
            </button>
          ) : sessionStatus === 'unconfigured' ? (
            <div className="rounded-md border border-[var(--horizon-toggle-border)] bg-[var(--horizon-toggle-bg)] px-4 py-3 text-[13px] leading-[1.5] text-[var(--horizon-muted)]">
              <div className="flex items-center gap-2 font-semibold text-[var(--horizon-ink)]">
                <FcGoogle className="h-4 w-4 shrink-0" aria-hidden="true" />
                <span>Google sign-in is not configured</span>
              </div>
              <p className="mt-1 text-[12.5px]">
                This environment does not have Google sign-in enabled yet.
              </p>
            </div>
          ) : (
            <button
              type="button"
              disabled={busy || sessionStatus === 'loading'}
              onClick={() => void handleGoogle()}
              {...bindEmphasis}
              className="lp-google-btn inline-flex min-h-[48px] w-full cursor-pointer items-center justify-center gap-2.5 px-4 text-[14px] font-medium"
            >
              {busy ? (
                <>
                  <FiLoader
                    className="h-[18px] w-[18px] shrink-0 motion-safe:animate-spin"
                    aria-hidden="true"
                  />
                  <span>Redirecting to Google…</span>
                </>
              ) : (
                <>
                  <FcGoogle className="h-[18px] w-[18px] shrink-0" aria-hidden="true" />
                  <span>{isDenied ? 'Try another Google account' : 'Continue with Google'}</span>
                </>
              )}
            </button>
          )}

          <div aria-live="polite" className="sr-only">
            {busy ? 'Redirecting to Google sign-in.' : ''}
          </div>

          {(isDenied || isCancelled || isOAuthServiceError) && (
            <div className="mt-2.5 text-center">
              <Link
                href="/sign-in"
                className="inline-flex min-h-11 items-center justify-center px-3 text-[13px] font-medium text-[var(--horizon-muted)] underline hover:text-[var(--horizon-ink)]"
              >
                Back to sign in
              </Link>
            </div>
          )}
        </div>

        {actionError && (
          <div
            role="alert"
            className="mt-3.5 flex items-start gap-2 rounded-md border border-[var(--danger-ink)]/35 bg-[var(--danger-bg)] px-3.5 py-2.5 text-[12.5px] leading-[1.45] text-[var(--danger-ink)]"
          >
            <FiAlertCircle className="mt-0.5 h-4 w-4 shrink-0" aria-hidden="true" />
            <span>{actionError}</span>
          </div>
        )}

        {/* Discreet local fixture controls ONLY in explicit local dev/E2E builds */}
        {process.env.NEXT_PUBLIC_ENABLE_FIXTURE_AUTH === 'true' && (
          <div className="mt-7 border-t border-[var(--horizon-toggle-border)] pt-4">
            <p className="text-[12px] font-semibold text-[var(--horizon-ink)]">
              Local development sign-in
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
                  className="lp-btn-primary inline-flex min-h-11 w-full cursor-pointer items-center justify-center rounded-md px-4 text-[13px] font-semibold disabled:opacity-50"
                >
                  Sign in as {p.label} ({p.role})
                </button>
              ))}
              <button
                type="button"
                disabled={busy}
                onClick={() => void handleFixtureLogin('member.only@dlsu.edu.ph')}
                className="inline-flex min-h-11 w-full cursor-pointer items-center justify-center rounded-md border border-[var(--horizon-toggle-border)] bg-[var(--horizon-toggle-bg)] px-4 text-[13px] font-medium text-[var(--horizon-ink)] hover:opacity-90 disabled:opacity-50"
              >
                Test denied user (no Launchpad role)
              </button>
            </div>
          </div>
        )}

        <p className="mt-3.5 text-[12.5px] leading-[1.6] text-[var(--horizon-subtle)]">
          Use your DLSU account. For authorized LSCS Technology Division officers.
        </p>

        <p className="mt-7 text-[12px] leading-[1.5] text-[var(--horizon-subtle)]">
          Need access? Contact{' '}
          <strong className="font-semibold text-[var(--horizon-ink)]">
            Systems &amp; Infrastructure.
          </strong>
        </p>
      </main>
    </div>
  );
}

export default function SignInPage() {
  return (
    <Suspense
      fallback={
        <div className="lp-horizon-surface flex min-h-svh items-center justify-center p-8 text-[14px] text-[var(--horizon-muted)]">
          Loading Launchpad…
        </div>
      }
    >
      <SignInExperience />
    </Suspense>
  );
}
