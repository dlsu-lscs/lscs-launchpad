import type { Metadata } from 'next';
import type { ReactNode } from 'react';
import { ThemeProvider } from '@/components/ThemeProvider';
import './globals.css';

export const metadata: Metadata = {
  title: 'LSCS Launchpad — From idea to deployment',
  description: 'Internal developer platform for the LSCS Technology Division — from idea to deployment.',
  icons: { icon: '/favicon.svg' },
};

const THEME_INIT_SCRIPT = `(() => {
  try {
    const pref = localStorage.getItem('apollo-theme') || 'system';
    const valid = pref === 'light' || pref === 'dark' || pref === 'system' ? pref : 'system';
    const resolved = valid === 'system'
      ? (window.matchMedia('(prefers-color-scheme: dark)').matches ? 'dark' : 'light')
      : valid;
    const root = document.documentElement;
    root.dataset.theme = resolved;
    root.dataset.themePref = valid;
    root.style.colorScheme = resolved;
    if (localStorage.getItem('lp-sidebar-collapsed') === '1') root.dataset.sidebarCollapsed = '1';
  } catch {
    document.documentElement.dataset.theme = 'light';
  }
})();`;

export default function RootLayout({ children }: { children: ReactNode }) {
  return (
    <html lang="en" suppressHydrationWarning>
      <head>
        <meta name="color-scheme" content="light dark" />
        <script dangerouslySetInnerHTML={{ __html: THEME_INIT_SCRIPT }} />
      </head>
      <body>
        <ThemeProvider>{children}</ThemeProvider>
      </body>
    </html>
  );
}
