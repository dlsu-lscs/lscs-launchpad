import {
  FiAlertTriangle,
  FiCheckCircle,
  FiClock,
  FiMinusCircle,
  FiPauseCircle,
  FiXCircle,
} from 'react-icons/fi';
import type { IntentStatus } from '@/lib/api';

type VisualStatus = IntentStatus | 'unverified' | 'held';

const STATUS_META: Record<
  VisualStatus,
  {
    label: string;
    color: string;
    bg: string;
    border: string;
    Icon: typeof FiClock;
  }
> = {
  pending_review: {
    label: 'Pending review',
    color: 'var(--hist-ink)',
    bg: 'var(--hist-bg)',
    border: 'var(--hist-border)',
    Icon: FiClock,
  },
  approved: {
    label: 'Approved',
    color: 'var(--ready-ink)',
    bg: 'var(--ready-bg)',
    border: 'var(--ready-border)',
    Icon: FiCheckCircle,
  },
  rejected: {
    label: 'Rejected',
    color: 'var(--danger-ink)',
    bg: 'var(--danger-bg)',
    border: 'var(--danger-border)',
    Icon: FiXCircle,
  },
  dispatching: {
    label: 'Dispatching',
    color: 'var(--hist-ink)',
    bg: 'var(--hist-bg)',
    border: 'var(--hist-border)',
    Icon: FiClock,
  },
  verified_ready: {
    label: 'Verified ready',
    color: 'var(--ready-ink)',
    bg: 'var(--ready-bg)',
    border: 'var(--ready-border)',
    Icon: FiCheckCircle,
  },
  failed: {
    label: 'Failed',
    color: 'var(--danger-ink)',
    bg: 'var(--danger-bg)',
    border: 'var(--danger-border)',
    Icon: FiXCircle,
  },
  unknown_reconcile: {
    label: 'Needs reconciliation',
    color: 'var(--attn-ink)',
    bg: 'var(--attn-bg)',
    border: 'var(--attn-border)',
    Icon: FiAlertTriangle,
  },
  held: {
    label: 'Dispatch held',
    color: 'var(--attn-ink)',
    bg: 'var(--attn-bg)',
    border: 'var(--attn-border)',
    Icon: FiPauseCircle,
  },
  unverified: {
    label: 'Not verified',
    color: 'var(--unver-ink)',
    bg: 'var(--unver-bg)',
    border: 'var(--unver-border)',
    Icon: FiMinusCircle,
  },
};

export function StatusPill({ status }: { status: VisualStatus }) {
  const meta = STATUS_META[status];
  const Icon = meta.Icon;
  return (
    <span
      className="inline-flex min-h-6 items-center gap-1.5 whitespace-nowrap rounded-full border px-2.5 py-0.5 text-[11.5px] font-semibold leading-tight"
      style={{
        color: meta.color,
        backgroundColor: meta.bg,
        borderColor: meta.border,
      }}
    >
      <Icon className="h-3 w-3 shrink-0" aria-hidden="true" />
      {meta.label}
    </span>
  );
}
