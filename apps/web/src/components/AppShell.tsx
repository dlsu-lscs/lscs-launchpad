'use client';

import Link from 'next/link';
import { usePathname } from 'next/navigation';
import { useEffect, useRef, useState } from 'react';
import type { ReactNode } from 'react';
import {
  FiCheck,
  FiChevronRight,
  FiClock,
  FiLayers,
  FiLogOut,
  FiMonitor,
  FiMoon,
  FiMoreVertical,
  FiSidebar,
  FiSun,
  FiX,
} from 'react-icons/fi';
import {
  createFixtureSession,
  getSession,
  logoutSession,
} from '@/lib/api';
import type { SessionPrincipal } from '@/lib/api';
import { useTheme } from './ThemeProvider';
import type { ThemePref } from './ThemeProvider';

export type BreadcrumbItem = {
  label: string;
  href?: string;
};

const NAV_ITEMS = [
  { href: '/services', label: 'Services', Icon: FiLayers },
  { href: '/deployments', label: 'Deployments', Icon: FiClock },
] as const;

export function AppShell({
  title,
  breadcrumbs,
  fullBleed = false,
  children,
}: {
  title: string;
  breadcrumbs?: ReadonlyArray<BreadcrumbItem>;
  fullBleed?: boolean;
  children: ReactNode;
}) {
  const pathname = usePathname();
  const { pref, setPref } = useTheme();
  const [collapsed, setCollapsed] = useState(false);
  const [drawerOpen, setDrawerOpen] = useState(false);
  const [menuOpen, setMenuOpen] = useState(false);
  const [drawerMenuOpen, setDrawerMenuOpen] = useState(false);
  const [authError, setAuthError] = useState<string | null>(null);
  const [signingOut, setSigningOut] = useState(false);
  const [principal, setPrincipal] = useState<SessionPrincipal | null>(null);
  const [sessionMode, setSessionMode] = useState<'fixture' | 'core-v3' | null>(null);
  const [executorMode, setExecutorMode] = useState<'fixture' | 'dokploy' | 'disabled' | null>(null);
  const menuRef = useRef<HTMLDivElement | null>(null);
  const triggerRef = useRef<HTMLButtonElement | null>(null);
  const drawerBtnRef = useRef<HTMLButtonElement | null>(null);
  const drawerCloseRef = useRef<HTMLButtonElement | null>(null);

  useEffect(() => {
    try {
      const saved = localStorage.getItem('lp-sidebar-collapsed') === '1';
      setCollapsed(saved);
      if (saved) document.documentElement.dataset.sidebarCollapsed = '1';
      else delete document.documentElement.dataset.sidebarCollapsed;
    } catch {}
  }, []);

  useEffect(() => {
    let active = true;
    getSession()
      .then((sess) => {
        if (!active) return;
        if (!sess.authenticated || !sess.principal) {
          let hadSession = false;
          try {
            hadSession = sessionStorage.getItem('lp-had-session') === '1';
            sessionStorage.removeItem('lp-had-session');
          } catch {}
          const currentPath = window.location.pathname || '/services';
          if (hadSession) {
            window.location.replace(`/sign-in?state=expired&next=${encodeURIComponent(currentPath)}`);
          } else if (currentPath !== '/services' && currentPath !== '/') {
            window.location.replace(`/sign-in?next=${encodeURIComponent(currentPath)}`);
          } else {
            window.location.replace('/sign-in');
          }
          return;
        }
        try {
          sessionStorage.setItem('lp-had-session', '1');
        } catch {}
        setPrincipal(sess.principal);
        setSessionMode(sess.mode);
        setExecutorMode(sess.executorMode ?? 'fixture');
      })
      .catch(() => {
        if (!active) return;
        setAuthError('Could not verify your session with the Launchpad API.');
      });
    return () => {
      active = false;
    };
  }, []);

  const toggleCollapse = () => {
    setCollapsed((prev) => {
      const next = !prev;
      try { localStorage.setItem('lp-sidebar-collapsed', next ? '1' : '0'); } catch {}
      if (next) document.documentElement.dataset.sidebarCollapsed = '1';
      else delete document.documentElement.dataset.sidebarCollapsed;
      return next;
    });
  };

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'b') {
        const tag = (e.target as HTMLElement | null)?.tagName;
        if (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT') return;
        e.preventDefault();
        toggleCollapse();
      }
      if (e.key === 'Escape') {
        if (menuOpen) {
          setMenuOpen(false);
          triggerRef.current?.focus();
        }
        if (drawerOpen) {
          setDrawerOpen(false);
          drawerBtnRef.current?.focus();
        }
      }
    };
    document.addEventListener('keydown', onKey);
    return () => document.removeEventListener('keydown', onKey);
  }, [menuOpen, drawerOpen]);

  useEffect(() => {
    const onClick = (e: MouseEvent) => {
      if (menuOpen && menuRef.current && !menuRef.current.contains(e.target as Node)) {
        setMenuOpen(false);
      }
    };
    document.addEventListener('click', onClick);
    return () => document.removeEventListener('click', onClick);
  }, [menuOpen]);

  useEffect(() => {
    if (drawerOpen) drawerCloseRef.current?.focus();
  }, [drawerOpen]);

  const displayName = principal?.fullName.replace(/\s*\(Synthetic\)\s*/i, '') ?? 'Loading session…';
  const displayEmail = principal?.email ?? '';
  const displayRole = principal
    ? `${principal.launchpadRoles.join(', ') || 'No role'}${principal.provider === 'fixture' ? ' · Fixture' : ''}`
    : 'Verifying session';
  const initials = principal
    ? displayName
        .split(' ')
        .map((p) => p[0])
        .join('')
        .slice(0, 2)
        .toUpperCase()
    : '··';

  const isActive = (href: string) => pathname === href || pathname.startsWith(`${href}/`);
  const themeChoices: ReadonlyArray<{ value: ThemePref; label: string; Icon: typeof FiSun }> = [
    { value: 'light', label: 'Light', Icon: FiSun },
    { value: 'dark', label: 'Dark', Icon: FiMoon },
    { value: 'system', label: 'System', Icon: FiMonitor },
  ];

  const handleSwitchPersona = async (email: string) => {
    setAuthError(null);
    try {
      await createFixtureSession(email);
      setMenuOpen(false);
      setDrawerMenuOpen(false);
      window.location.reload();
    } catch (err) {
      setAuthError(err instanceof Error ? err.message : 'Could not switch fixture session.');
    }
  };

  const handleSignOut = async () => {
    setAuthError(null);
    setSigningOut(true);
    try {
      await logoutSession();
      try {
        sessionStorage.removeItem('lp-had-session');
      } catch {}
      window.location.assign('/sign-in');
    } catch (err) {
      setSigningOut(false);
      setAuthError(err instanceof Error ? err.message : 'Sign-out failed. Please try again.');
    }
  };

  const envIndicator =
    executorMode === 'disabled'
      ? { label: 'Development · Dispatch held', dot: 'var(--attn-ink)' }
      : sessionMode === 'core-v3'
        ? { label: 'Development', dot: 'var(--ready-ink)' }
        : { label: 'Development · Fixture', dot: 'var(--hist-ink)' };

  const renderMenuItems = (isDrawer: boolean) => (
    <>
      <div className="mb-1 border-b border-[var(--line)] px-2.5 py-2">
        <div className="text-[13px] font-semibold text-[var(--ink)]">{displayName}</div>
        {displayEmail && <div className="truncate text-[12px] text-[var(--ink-3)]">{displayEmail}</div>}
      </div>

      {process.env.NEXT_PUBLIC_ENABLE_FIXTURE_AUTH === 'true' && (
        <>
          <div className="px-2.5 pt-1 pb-1 text-[11px] font-semibold uppercase tracking-wider text-[var(--ink-3)]">
            Nonprod fixture switch
          </div>
          {[
            { email: 'alice.requester@dlsu.edu.ph', label: 'Alice Requester' },
            { email: 'bob.reviewer@dlsu.edu.ph', label: 'Bob Reviewer' },
          ].map((p) => (
            <button
              key={p.email}
              type="button"
              role="menuitemradio"
              aria-checked={principal?.email === p.email}
              onClick={() => void handleSwitchPersona(p.email)}
              className={`flex w-full items-center justify-between rounded px-2.5 text-left text-[13px] transition-colors hover:bg-[var(--hover)] ${
                isDrawer ? 'min-h-11 py-2' : 'py-1.5'
              }`}
            >
              <span>{p.label}</span>
              {principal?.email === p.email && <FiCheck className="h-3.5 w-3.5" aria-hidden="true" />}
            </button>
          ))}
          <div className="my-1 h-px bg-[var(--line)]" />
        </>
      )}

      <div className="px-2.5 pt-1 pb-1 text-[11px] font-semibold uppercase tracking-wider text-[var(--ink-3)]">
        Appearance
      </div>
      {themeChoices.map(({ value, label, Icon }) => (
        <button
          key={value}
          type="button"
          role="menuitemradio"
          aria-checked={pref === value}
          onClick={() => {
            setPref(value);
            if (isDrawer) {
              setDrawerMenuOpen(false);
            } else {
              setMenuOpen(false);
              triggerRef.current?.focus();
            }
          }}
          className={`flex w-full items-center justify-between rounded px-2.5 text-left text-[13px] transition-colors hover:bg-[var(--hover)] ${
            isDrawer ? 'min-h-11 py-2' : 'py-1.5'
          }`}
        >
          <span className="inline-flex items-center gap-2">
            <Icon className="h-3.5 w-3.5" aria-hidden="true" />
            {label}
          </span>
          {pref === value && <FiCheck className="h-3.5 w-3.5" aria-hidden="true" />}
        </button>
      ))}
      <div className="my-1 h-px bg-[var(--line)]" />
      <button
        type="button"
        role="menuitem"
        disabled={signingOut}
        onClick={() => void handleSignOut()}
        className={`flex w-full items-center gap-2 rounded px-2.5 text-left text-[13px] transition-colors hover:bg-[var(--hover)] disabled:opacity-50 ${
          isDrawer ? 'min-h-11 py-2' : 'py-1.5'
        }`}
      >
        <FiLogOut className="h-3.5 w-3.5" aria-hidden="true" />
        {signingOut ? 'Signing out…' : 'Sign out'}
      </button>
      {authError && (
        <div
          role="alert"
          className="mt-1.5 rounded border border-[var(--danger-border)] bg-[var(--danger-bg)] px-2.5 py-2 text-[12px] text-[var(--danger-ink)]"
        >
          {authError}
        </div>
      )}
    </>
  );

  const renderSidebarBody = (isDrawer: boolean) => (
    <>
      {isDrawer ? (
        <div className="flex h-14 items-center justify-between border-b border-[var(--sidebar-line)] px-4">
          <img src="/brand/launchpad-wordmark-ivory.svg" alt="LSCS Launchpad" className="h-[21px] w-auto" />
          <button
            ref={drawerCloseRef}
            type="button"
            onClick={() => {
              setDrawerOpen(false);
              drawerBtnRef.current?.focus();
            }}
            aria-label="Close navigation menu"
            className="inline-flex h-11 w-11 items-center justify-center rounded-md text-[var(--sidebar-ink)] hover:bg-[var(--sidebar-hover)]"
          >
            <FiX className="h-5 w-5" aria-hidden="true" />
          </button>
        </div>
      ) : (
        <Link
          href="/services"
          aria-label="LSCS Launchpad home"
          className={`flex h-[52px] items-center overflow-hidden border-b border-[var(--sidebar-line)] ${
            collapsed ? 'justify-center px-0' : 'justify-start px-5'
          }`}
        >
          {collapsed ? (
            <img src="/brand/launchpad-rocket-l-ivory.svg" alt="" className="h-6 w-6" />
          ) : (
            <img src="/brand/launchpad-wordmark-ivory.svg" alt="LSCS Launchpad" className="h-[21px] w-auto" />
          )}
        </Link>
      )}

      <div className="flex-1 overflow-y-auto px-2.5 py-4">
        {(!collapsed || isDrawer) && (
          <div className="px-2.5 pb-2 text-[11px] font-semibold uppercase tracking-[0.08em] text-[var(--sidebar-muted)]">
            Platform
          </div>
        )}
        <nav className="flex flex-col gap-0.5" aria-label={isDrawer ? 'Mobile primary' : 'Primary'}>
          {NAV_ITEMS.map(({ href, label, Icon }) => {
            const active = isActive(href);
            return (
              <Link
                key={href}
                href={href}
                aria-current={active ? 'page' : undefined}
                aria-label={label}
                title={collapsed && !isDrawer ? label : undefined}
                onClick={() => setDrawerOpen(false)}
                className={`lp-sidebar-link ${collapsed && !isDrawer ? 'justify-center px-0' : ''}`}
              >
                <Icon
                  className="h-4 w-4 shrink-0"
                  style={active ? { color: 'var(--gold)' } : undefined}
                  aria-hidden="true"
                />
                {(!collapsed || isDrawer) && <span>{label}</span>}
              </Link>
            );
          })}
        </nav>
      </div>

      <div className="relative border-t border-[var(--sidebar-line)] p-2.5" ref={isDrawer ? undefined : menuRef}>
        <button
          ref={isDrawer ? undefined : triggerRef}
          type="button"
          aria-haspopup="menu"
          aria-expanded={isDrawer ? drawerMenuOpen : menuOpen}
          aria-label="Account and appearance menu"
          onClick={() => (isDrawer ? setDrawerMenuOpen((o) => !o) : setMenuOpen((o) => !o))}
          className={`flex min-h-11 w-full items-center gap-2.5 rounded-md px-2 py-1.5 text-left text-[var(--sidebar-ink)] transition-colors hover:bg-[var(--sidebar-hover)] ${
            collapsed && !isDrawer ? 'justify-center px-0' : 'justify-between'
          }`}
        >
          <span
            aria-hidden="true"
            className="inline-flex h-7 w-7 shrink-0 items-center justify-center rounded-full bg-[var(--gold)] text-[11px] font-bold text-[var(--gold-ink)]"
          >
            {initials}
          </span>
          {(!collapsed || isDrawer) && (
            <>
              <span className="min-w-0 flex-1">
                <span className="block truncate text-[13px] font-semibold leading-tight">{displayName}</span>
                <span className="block truncate text-[11.5px] leading-tight text-[var(--sidebar-muted)] capitalize">
                  {displayRole}
                </span>
              </span>
              <FiMoreVertical className="h-4 w-4 shrink-0 text-[var(--sidebar-muted)]" aria-hidden="true" />
            </>
          )}
        </button>

        {menuOpen && !isDrawer && (
          <div
            role="menu"
            aria-label="Account and appearance"
            className="lp-popover lp-animate-in absolute bottom-full left-2.5 z-50 mb-2 w-60 p-1.5"
          >
            {renderMenuItems(false)}
          </div>
        )}

        {drawerMenuOpen && isDrawer && (
          <div
            role="menu"
            aria-label="Mobile account and appearance"
            className="lp-popover lp-animate-in mt-2 w-full p-1.5"
          >
            {renderMenuItems(true)}
          </div>
        )}
      </div>
    </>
  );

  return (
    <div className="flex min-h-svh bg-[var(--canvas)] text-[var(--ink)]">
      <a className="skip" href="#main">Skip to main content</a>

      <aside className="lp-sidebar sticky top-0 hidden h-svh shrink-0 flex-col md:flex" aria-label="Workspace navigation">
        {renderSidebarBody(false)}
      </aside>

      {drawerOpen && (
        <div role="dialog" aria-modal="true" aria-label="Navigation menu" className="fixed inset-0 z-50 md:hidden">
          <div
            className="fixed inset-0 bg-[#0B1320]/60"
            onClick={() => {
              setDrawerOpen(false);
              drawerBtnRef.current?.focus();
            }}
          />
          <aside className="lp-sidebar lp-drawer-in fixed inset-y-0 left-0 flex w-[min(280px,84vw)] flex-col shadow-2xl">
            {renderSidebarBody(true)}
          </aside>
        </div>
      )}

      <div className="flex min-w-0 flex-1 flex-col">
        <header className="sticky top-0 z-30 flex h-[52px] items-center justify-between gap-2 border-b border-[var(--line)] bg-[var(--sheet)] px-4 md:px-6">
          <div className="flex min-w-0 items-center gap-2">
            <button
              type="button"
              id="sb-desktop-toggle"
              onClick={toggleCollapse}
              aria-label={collapsed ? 'Expand sidebar' : 'Collapse sidebar'}
              aria-expanded={!collapsed}
              title="Toggle sidebar (Ctrl+B)"
              className="hidden h-8 w-8 shrink-0 items-center justify-center rounded-md text-[var(--ink-2)] transition-colors hover:bg-[var(--hover)] hover:text-[var(--ink)] md:inline-flex"
            >
              <FiSidebar className="h-4 w-4" aria-hidden="true" />
            </button>
            <button
              ref={drawerBtnRef}
              type="button"
              id="sb-mobile-toggle"
              onClick={() => setDrawerOpen(true)}
              aria-label="Open navigation menu"
              aria-expanded={drawerOpen}
              className="inline-flex min-h-11 shrink-0 items-center gap-1.5 rounded-md px-2 text-[13px] font-medium text-[var(--ink)] hover:bg-[var(--hover)] md:hidden"
            >
              <FiSidebar className="h-4 w-4" aria-hidden="true" />
              <span>Menu</span>
            </button>
            <span className="h-4 w-px shrink-0 bg-[var(--line)]" aria-hidden="true" />

            {breadcrumbs && breadcrumbs.length > 0 ? (
              <nav aria-label="Breadcrumb" className="min-w-0">
                <ol className="flex min-w-0 items-center gap-1 text-[13px]">
                  {breadcrumbs.map((crumb, idx) => {
                    const isLast = idx === breadcrumbs.length - 1;
                    return (
                      <li key={`${crumb.label}-${idx}`} className="flex min-w-0 items-center gap-1">
                        {idx > 0 && (
                          <FiChevronRight
                            className="hidden h-3.5 w-3.5 shrink-0 text-[var(--ink-3)] sm:block"
                            aria-hidden="true"
                          />
                        )}
                        {crumb.href && !isLast ? (
                          <Link
                            href={crumb.href}
                            className="hidden truncate text-[var(--ink-2)] transition-colors hover:text-[var(--ink)] sm:inline"
                          >
                            {crumb.label}
                          </Link>
                        ) : (
                          <span
                            aria-current={isLast ? 'page' : undefined}
                            className="truncate font-semibold text-[var(--ink)]"
                          >
                            {crumb.label}
                          </span>
                        )}
                      </li>
                    );
                  })}
                </ol>
              </nav>
            ) : (
              <span className="truncate text-[13.5px] font-semibold text-[var(--ink)]">{title}</span>
            )}
          </div>

          <span className="inline-flex shrink-0 items-center gap-1.5 rounded-full border border-[var(--line)] bg-[var(--well)] px-2.5 py-1 text-[11.5px] font-medium text-[var(--ink-2)]">
            <span
              className="h-1.5 w-1.5 shrink-0 rounded-full"
              style={{ backgroundColor: envIndicator.dot }}
              aria-hidden="true"
            />
            <span className="hidden sm:inline">{envIndicator.label}</span>
            <span className="sm:hidden">{executorMode === 'disabled' ? 'Held' : 'Dev'}</span>
          </span>
        </header>

        <main
          id="main"
          tabIndex={-1}
          className={
            fullBleed
              ? 'flex-1 pb-14 focus:outline-none'
              : 'mx-auto w-full max-w-[1120px] flex-1 px-4 pt-6 pb-14 focus:outline-none md:px-6'
          }
        >
          {authError && !menuOpen && !drawerMenuOpen && (
            <div
              role="alert"
              className={`${
                fullBleed ? 'mx-auto mt-4 max-w-[1120px] px-4 md:px-6' : 'mb-4'
              }`}
            >
              <div className="rounded-md border border-[var(--danger-border)] bg-[var(--danger-bg)] px-3.5 py-2.5 text-[13px] text-[var(--danger-ink)]">
                {authError}
              </div>
            </div>
          )}
          {children}
        </main>

        <footer className="mx-auto flex w-full max-w-[1120px] flex-wrap items-center justify-between gap-2 border-t border-[var(--line)] px-4 py-4 text-[12px] text-[var(--ink-3)] md:px-6">
          <span>LSCS Launchpad · Governed nonproduction delivery</span>
          <span>
            {executorMode === 'disabled'
              ? 'Automated dispatch held · Independent review active'
              : executorMode === 'dokploy'
                ? 'Independent review and readiness verification active'
                : 'Nonproduction sandbox · Zero live infrastructure calls'}
          </span>
        </footer>
      </div>
    </div>
  );
}
