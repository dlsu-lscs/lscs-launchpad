'use client';

import { useState } from 'react';
import { FiCheckCircle, FiGitPullRequest, FiLayers, FiShield } from 'react-icons/fi';

export type ReleaseStage = {
  id: string;
  step: string;
  label: string;
  heading: string;
  description: string;
  Icon: typeof FiLayers;
  x: number;
  y: number;
};

export const RELEASE_STAGES: readonly ReleaseStage[] = [
  {
    id: 'catalog',
    step: '01',
    label: 'Catalog',
    heading: 'Service discovery',
    description:
      'Find registered LSCS services, owning teams, repositories, and readiness requirements in one place.',
    Icon: FiLayers,
    x: 71,
    y: 94,
  },
  {
    id: 'request',
    step: '02',
    label: 'Request',
    heading: 'Traceable intent',
    description:
      'Propose a deployment pinned to an exact Git commit and immutable container digest with preflight checks.',
    Icon: FiGitPullRequest,
    x: 224,
    y: 72,
  },
  {
    id: 'review',
    step: '03',
    label: 'Review',
    heading: 'Independent approval',
    description:
      'Require a second qualified officer to review every release. Changing the intent invalidates prior approval.',
    Icon: FiShield,
    x: 376,
    y: 48,
  },
  {
    id: 'verify',
    step: '04',
    label: 'Verify',
    heading: 'Evidence-based readiness',
    description:
      'Inspect immutable audit history and readiness evidence before marking a release ready.',
    Icon: FiCheckCircle,
    x: 529,
    y: 26,
  },
] as const;

const TRACK_LEAD = 'M 14 98 C 34 97, 52 95, 71 94';
const TRACK_SEGMENTS = [
  'M 71 94 C 122 90, 172 79, 224 72',
  'M 224 72 C 274 65, 325 56, 376 48',
  'M 376 48 C 427 40, 478 31, 529 26',
] as const;
const TRACK_TAIL = 'M 529 26 C 550 24, 570 23, 586 22';

export function SignInReleasePath({ variant }: { variant: 'stage' | 'compact' }) {
  const [activeIndex, setActiveIndex] = useState(0);
  const active = RELEASE_STAGES[activeIndex] ?? RELEASE_STAGES[0]!;
  const ActiveIcon = active.Icon;

  if (variant === 'compact') {
    return (
      <section aria-labelledby="release-path-compact-heading" className="w-full">
        <div className="mb-3 flex items-baseline justify-between gap-2">
          <h2
            id="release-path-compact-heading"
            className="text-[14px] font-semibold tracking-[-0.01em] text-[var(--ink)]"
          >
            How Launchpad works
          </h2>
          <span className="mono text-[12px] text-[var(--ink-3)]">
            {active.step} / 04
          </span>
        </div>

        <div
          className="grid grid-cols-2 gap-1.5 sm:grid-cols-4"
          role="group"
          aria-label="Release workflow stages"
        >
          {RELEASE_STAGES.map((stage, idx) => {
            const isActive = idx === activeIndex;
            const StageIcon = stage.Icon;
            return (
              <button
                key={stage.id}
                type="button"
                aria-pressed={isActive}
                onClick={() => setActiveIndex(idx)}
                className={`lp-stage-pill ${isActive ? 'lp-stage-pill-active' : ''}`}
              >
                <StageIcon className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
                <span>{stage.label}</span>
              </button>
            );
          })}
        </div>

        <div
          aria-live="polite"
          className="mt-3 rounded-lg border border-[var(--line)] bg-[var(--sheet)] px-4 py-3.5"
        >
          <div className="flex items-center gap-2 text-[14px] font-semibold text-[var(--ink)]">
            <ActiveIcon className="h-4 w-4 shrink-0 text-[var(--ink-2)]" aria-hidden="true" />
            <span>{active.heading}</span>
          </div>
          <p className="mt-1.5 text-[13.5px] leading-[1.55] text-[var(--ink-2)]">
            {active.description}
          </p>
        </div>
      </section>
    );
  }

  return (
    <section aria-labelledby="release-path-heading" className="w-full">
      <h2 id="release-path-heading" className="sr-only">
        Release workflow overview
      </h2>

      {/* Bespoke geometric trajectory echoing the rocket-L upward sweep */}
      <div className="mb-2 w-full">
        <svg
          viewBox="0 0 600 118"
          fill="none"
          aria-hidden="true"
          className="block h-auto w-full overflow-visible"
        >
          {/* Subtle architectural calibration ticks aligned with each stage */}
          {RELEASE_STAGES.map((stage, idx) => (
            <g key={`tick-${stage.id}`}>
              <line
                x1={stage.x}
                y1={stage.y + 12}
                x2={stage.x}
                y2={114}
                stroke={idx <= activeIndex ? 'rgba(233, 185, 73, 0.42)' : 'rgba(203, 215, 232, 0.16)'}
                strokeWidth="1"
                strokeDasharray="2 3"
              />
            </g>
          ))}

          {/* Full base rail */}
          <path
            d={TRACK_LEAD}
            stroke="#E9B949"
            strokeWidth="2.5"
            strokeLinecap="round"
          />
          {TRACK_SEGMENTS.map((d, idx) => (
            <path
              key={`base-${idx}`}
              d={d}
              stroke="rgba(203, 215, 232, 0.25)"
              strokeWidth="2"
              strokeLinecap="round"
            />
          ))}
          <path
            d={TRACK_TAIL}
            stroke="rgba(203, 215, 232, 0.20)"
            strokeWidth="2"
            strokeLinecap="round"
            strokeDasharray="3 5"
          />

          {/* Active trajectory progress */}
          {TRACK_SEGMENTS.map((d, idx) => (
            <path
              key={`prog-${idx}`}
              d={d}
              stroke="#E9B949"
              strokeWidth="2.5"
              strokeLinecap="round"
              className="lp-path-seg"
              style={{
                opacity: idx < activeIndex ? 1 : 0,
                strokeDasharray: 220,
                strokeDashoffset: idx < activeIndex ? 0 : 220,
              }}
            />
          ))}

          {/* Stage node markers */}
          {RELEASE_STAGES.map((stage, idx) => {
            const isSelected = idx === activeIndex;
            const isReached = idx <= activeIndex;
            return (
              <g key={`node-${stage.id}`}>
                {isSelected && (
                  <circle
                    cx={stage.x}
                    cy={stage.y}
                    r="12"
                    fill="none"
                    stroke="rgba(233, 185, 73, 0.40)"
                    strokeWidth="1.25"
                  />
                )}
                <circle
                  cx={stage.x}
                  cy={stage.y}
                  r={isSelected ? 5.5 : 4.5}
                  fill={isReached ? '#E9B949' : 'var(--auth-stage-bg)'}
                  stroke={isReached ? '#E9B949' : 'rgba(203, 215, 232, 0.55)'}
                  strokeWidth="2"
                  className="lp-path-node"
                />
              </g>
            );
          })}
        </svg>
      </div>

      {/* Interactive stage controls aligned beneath trajectory nodes */}
      <div
        className="grid grid-cols-4 gap-2.5"
        role="group"
        aria-label="Release workflow stages"
      >
        {RELEASE_STAGES.map((stage, idx) => {
          const isActive = idx === activeIndex;
          const isCompleted = idx < activeIndex;
          return (
            <button
              key={stage.id}
              type="button"
              aria-pressed={isActive}
              onClick={() => setActiveIndex(idx)}
              className={`lp-stage-btn ${isActive ? 'lp-stage-btn-active' : ''} ${
                isCompleted ? 'lp-stage-btn-reached' : ''
              }`}
            >
              <span className="mono block text-[11.5px] leading-none opacity-80">
                {stage.step}
              </span>
              <span className="mt-1.5 block text-[14px] font-semibold leading-tight">
                {stage.label}
              </span>
            </button>
          );
        })}
      </div>

      {/* Single calm readout panel for the selected stage */}
      <div
        aria-live="polite"
        className="mt-5 rounded-lg border border-[rgba(245,243,237,0.14)] bg-[rgba(245,243,237,0.055)] px-5 py-4"
      >
        <div className="flex items-center gap-2.5">
          <ActiveIcon className="h-4 w-4 shrink-0 text-[#E9B949]" aria-hidden="true" />
          <h3 className="text-[15px] font-semibold tracking-[-0.01em] text-[#F5F3ED]">
            {active.heading}
          </h3>
        </div>
        <p className="mt-2 max-w-[54ch] text-[14px] leading-[1.6] text-[#CBD7E8]">
          {active.description}
        </p>
      </div>
    </section>
  );
}
