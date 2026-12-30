import {
  FiAlertTriangle,
  FiCheck,
  FiClock,
  FiPauseCircle,
  FiX,
} from 'react-icons/fi';
import type { DeploymentExecution, DeploymentIntent } from '@/lib/api';

type StepState = 'done' | 'current' | 'attention' | 'failed' | 'upcoming';

type Step = {
  id: string;
  title: string;
  detail: string;
  state: StepState;
};

export function LifecycleStepper({
  intent,
  executions,
  executorMode,
}: {
  intent: DeploymentIntent;
  executions: DeploymentExecution[];
  executorMode: 'fixture' | 'dokploy' | 'disabled';
}) {
  const preflightDone = Boolean(intent.preflightPassedAt);
  const preflightFailed = intent.preflightReport !== null && !intent.preflightReport.ok;
  const approved = Boolean(intent.approvedAt);
  const rejected = intent.status === 'rejected';
  const hasReconcile = intent.status === 'unknown_reconcile';
  const hasExecution = executions.length > 0;
  const isVerified = intent.status === 'verified_ready';
  const isFailed = intent.status === 'failed';
  const isDispatching = intent.status === 'dispatching';

  const preflightState: StepState = preflightDone
    ? 'done'
    : preflightFailed
      ? 'failed'
      : intent.status === 'pending_review'
        ? 'current'
        : 'upcoming';

  const reviewState: StepState = rejected
    ? 'failed'
    : approved
      ? 'done'
      : preflightDone && intent.status === 'pending_review'
        ? 'current'
        : 'upcoming';

  let executionState: StepState = 'upcoming';
  let executionDetail = 'Awaiting approval';
  if (hasReconcile) {
    executionState = 'attention';
    executionDetail = 'Needs reconciliation';
  } else if (isFailed) {
    executionState = 'failed';
    executionDetail = 'Confirmed failed';
  } else if (isVerified) {
    executionState = 'done';
    executionDetail = executorMode === 'dokploy' ? 'Dispatched (Dokploy)' : 'Dispatched';
  } else if (isDispatching) {
    executionState = 'done';
    executionDetail = 'Running, verifying';
  } else if (approved && executorMode === 'disabled') {
    executionState = 'attention';
    executionDetail = 'Dispatch held';
  } else if (approved) {
    executionState = 'current';
    executionDetail = hasExecution ? 'Re-evaluating' : 'Ready to dispatch';
  } else if (rejected) {
    executionState = 'upcoming';
    executionDetail = 'Blocked by rejection';
  }

  const readinessState: StepState = isVerified
    ? 'done'
    : isDispatching
      ? 'current'
      : 'upcoming';

  const steps: Step[] = [
    {
      id: 'recorded',
      title: 'Intent recorded',
      detail: 'SHA-256 locked',
      state: 'done',
    },
    {
      id: 'preflight',
      title: 'Preflight',
      detail: preflightDone
        ? 'Checks passed'
        : preflightFailed
          ? 'Missing prerequisites'
          : 'Config & route check',
      state: preflightState,
    },
    {
      id: 'review',
      title: 'Independent review',
      detail: rejected
        ? 'Rejected'
        : approved
          ? 'Exact hash approved'
          : 'Awaiting reviewer',
      state: reviewState,
    },
    {
      id: 'execution',
      title: 'Execution',
      detail: executionDetail,
      state: executionState,
    },
    {
      id: 'readiness',
      title: 'Readiness',
      detail: isVerified
        ? 'Verified ready'
        : isDispatching
          ? 'Pending identity check'
          : 'Identity & revision',
      state: readinessState,
    },
  ];

  const stateBorder: Record<StepState, string> = {
    done: 'border-t-[var(--ready-ink)]',
    current: 'border-t-[var(--ink)]',
    attention: 'border-t-[var(--attn-ink)]',
    failed: 'border-t-[var(--danger-ink)]',
    upcoming: 'border-t-[var(--line)]',
  };

  const stateText: Record<StepState, string> = {
    done: 'text-[var(--ready-ink)]',
    current: 'text-[var(--ink)]',
    attention: 'text-[var(--attn-ink)]',
    failed: 'text-[var(--danger-ink)]',
    upcoming: 'text-[var(--ink-3)]',
  };

  return (
    <ol
      aria-label="Deployment lifecycle"
      className="grid grid-cols-1 gap-2 sm:grid-cols-5 sm:gap-2.5"
    >
      {steps.map((step, index) => {
        const isCurrent = step.state === 'current' || step.state === 'attention';
        const Icon =
          step.state === 'done'
            ? FiCheck
            : step.state === 'failed'
              ? FiX
              : step.state === 'attention'
                ? executorMode === 'disabled' && !hasReconcile
                  ? FiPauseCircle
                  : FiAlertTriangle
                : FiClock;
        return (
          <li
            key={step.id}
            aria-current={isCurrent ? 'step' : undefined}
            className={`border-t-2 pt-2 ${stateBorder[step.state]}`}
          >
            <div className={`flex items-center gap-1.5 text-[12.5px] font-semibold ${stateText[step.state]}`}>
              <Icon className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
              <span>
                {index + 1}. {step.title}
              </span>
            </div>
            <div className="mt-0.5 pl-5 text-[11.5px] text-[var(--ink-3)]">{step.detail}</div>
          </li>
        );
      })}
    </ol>
  );
}
