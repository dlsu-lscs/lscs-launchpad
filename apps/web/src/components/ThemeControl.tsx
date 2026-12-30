'use client';

import type { CSSProperties } from 'react';
import { FiMonitor, FiMoon, FiSun } from 'react-icons/fi';
import { useTheme } from './ThemeProvider';
import type { ThemePref } from './ThemeProvider';

const OPTIONS: ReadonlyArray<{ value: ThemePref; label: string; Icon: typeof FiSun }> = [
  { value: 'light', label: 'Light theme', Icon: FiSun },
  { value: 'dark', label: 'Dark theme', Icon: FiMoon },
  { value: 'system', label: 'System theme', Icon: FiMonitor },
];

/**
 * Compact segmented appearance switcher inspired by Motion Primitives
 * AnimatedBackground (MIT), implemented with a GPU-only CSS sliding pill.
 */
export function ThemeControl() {
  const { pref, setPref } = useTheme();
  const activeIdx = Math.max(
    0,
    OPTIONS.findIndex((o) => o.value === pref)
  );

  return (
    <div
      role="group"
      aria-label="Appearance"
      className="relative inline-grid shrink-0 grid-cols-3 rounded-lg border border-[var(--line)] bg-[var(--well)] p-0.5"
      style={{ '--active-idx': activeIdx } as CSSProperties}
    >
      <span
        aria-hidden="true"
        className="lp-theme-slider pointer-events-none absolute top-0.5 bottom-0.5 left-0.5 w-[calc((100%-4px)/3)] rounded-md border border-[var(--line)] bg-[var(--sheet)] shadow-sm"
      />
      {OPTIONS.map(({ value, label, Icon }) => {
        const active = pref === value;
        return (
          <button
            key={value}
            type="button"
            aria-label={label}
            aria-pressed={active}
            title={label}
            onClick={() => setPref(value)}
            className={`relative z-10 inline-flex h-8 w-8 cursor-pointer items-center justify-center rounded-md transition-colors sm:h-8 sm:w-9 ${
              active
                ? 'text-[var(--ink)]'
                : 'text-[var(--ink-3)] hover:text-[var(--ink)]'
            }`}
          >
            <Icon className="h-3.5 w-3.5" aria-hidden="true" />
          </button>
        );
      })}
    </div>
  );
}
