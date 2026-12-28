import {
  FiAlertTriangle,
  FiCheckCircle,
  FiClock,
  FiMinusCircle,
  FiXCircle,
} from 'react-icons/fi';
import type { IntentStatus } from '@/lib/api';

const STATUS_META: Record<IntentStatus, { label: string; color: string; Icon: typeof FiClock }> = {
  pending_review: { label: 'Pending review', color: 'var(--hist-ink)', Icon: FiClock },
  approved: { label: 'Approved', color: 'var(--ready-ink)', Icon: FiCheckCircle },
  rejected: { label: 'Rejected', color: 'var(--danger-ink)', Icon: FiXCircle },
  dispatching: { label: 'Dispatching', color: 'var(--hist-ink)', Icon: FiClock },
  verified_ready: { label: 'Verified ready', color: 'var(--ready-ink)', Icon: FiCheckCircle },
  failed: { label: 'Failed', color: 'var(--danger-ink)', Icon: FiXCircle },
  unknown_reconcile: { label: 'Needs reconciliation', color: 'var(--attn-ink)', Icon: FiAlertTriangle },
};

export function StatusPill({ status }: { status: IntentStatus | 'unverified' }) {
  if (status === 'unverified') {
    return (
      <span className="inline-flex items-center gap-1.5 text-[12px] font-medium text-[var(--unver-ink)] whitespace-nowrap">
        <FiMinusCircle className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
        Not verified
      </span>
    );
  }
  const meta = STATUS_META[status];
  const Icon = meta.Icon;
  return (
    <span
      className="inline-flex items-center gap-1.5 text-[12px] font-medium whitespace-nowrap"
      style={{ color: meta.color }}
    >
      <Icon className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
      {meta.label}
    </span>
  );
}
