import { FiAlertTriangle, FiClock, FiLock, FiMinusCircle } from 'react-icons/fi';
import type { DeploymentExecution, DeploymentIntent } from '@/lib/api';
import { StatusMark } from './StatusMark';

type StepState = 'done' | 'current' | 'hold' | 'attention' | 'failed' | 'upcoming';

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
  executorMode: 'fixture' | 'dokploy' | 'disabled' | 'unknown';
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

  let dispatchState: StepState = 'upcoming';
  let dispatchDetail = 'Not started';
  if (hasReconcile) {
    dispatchState = 'attention';
    dispatchDetail = 'Needs reconcile';
  } else if (isFailed) {
    dispatchState = 'failed';
    dispatchDetail = 'Confirmed failed';
  } else if (isVerified) {
    dispatchState = 'done';
    dispatchDetail = executorMode === 'dokploy' ? 'Dispatched' : 'Completed';
  } else if (isDispatching) {
    dispatchState = 'done';
    dispatchDetail = 'Running';
  } else if (approved && executorMode === 'disabled') {
    dispatchState = 'hold';
    dispatchDetail = 'On hold';
  } else if (approved) {
    dispatchState = 'current';
    dispatchDetail = hasExecution ? 'Re-evaluating' : 'Ready';
  } else if (rejected) {
    dispatchState = 'upcoming';
    dispatchDetail = 'Blocked';
  }

  const verifyState: StepState = isVerified
    ? 'done'
    : isDispatching
      ? 'current'
      : 'upcoming';

  const steps: Step[] = [
    {
      id: 'request',
      title: 'Request',
      detail: 'Recorded',
      state: 'done',
    },
    {
      id: 'preflight',
      title: 'Preflight',
      detail: preflightDone ? 'Passed' : preflightFailed ? 'Failed' : 'Pending',
      state: preflightState,
    },
    {
      id: 'review',
      title: 'Review',
      detail: rejected ? 'Rejected' : approved ? 'Approved' : 'Pending',
      state: reviewState,
    },
    {
      id: 'dispatch',
      title: 'Dispatch',
      detail: dispatchDetail,
      state: dispatchState,
    },
    {
      id: 'verify',
      title: 'Verify',
      detail: isVerified ? 'Verified' : isDispatching ? 'Checking' : 'Not started',
      state: verifyState,
    },
  ];

  const detailTone: Record<StepState, string> = {
    done: 'text-[var(--ink-3)]',
    current: 'text-[var(--ink)] font-medium',
    hold: 'text-[var(--attn-ink)] font-medium',
    attention: 'text-[var(--attn-ink)] font-medium',
    failed: 'text-[var(--danger-ink)] font-medium',
    upcoming: 'text-[var(--ink-3)]',
  };

  return (
    <ol
      aria-label="Release progress"
      className="grid grid-cols-1 gap-4 sm:grid-cols-5 sm:gap-2"
    >
      {steps.map((step, i) => {
        const isCurrent =
          step.state === 'current' || step.state === 'hold' || step.state === 'attention';
        const lineDone = step.state === 'done';
        return (
          <li
            key={step.id}
            aria-current={isCurrent ? 'step' : undefined}
            className="relative flex items-start gap-3 sm:block"
          >
            {i < steps.length - 1 && (
              <span
                aria-hidden="true"
                className={`absolute top-7 bottom-[-16px] left-[13px] w-px sm:top-[13px] sm:right-2 sm:bottom-auto sm:left-8 sm:h-px sm:w-auto ${
                  lineDone ? 'bg-[var(--ready-ink)]/55' : 'bg-[var(--line)]'
                }`}
              />
            )}
            <div className="relative z-10 grid h-[27px] w-[27px] shrink-0 place-items-center rounded-full bg-[var(--sheet)]">
              {step.state === 'done' ? (
                <StatusMark status="done" size={26} />
              ) : step.state === 'failed' ? (
                <StatusMark status="failed" size={26} />
              ) : step.state === 'hold' ? (
                <FiLock className="h-[17px] w-[17px] text-[var(--attn-ink)]" aria-hidden="true" />
              ) : step.state === 'attention' ? (
                <FiAlertTriangle className="h-[18px] w-[18px] text-[var(--attn-ink)]" aria-hidden="true" />
              ) : step.state === 'current' ? (
                <FiClock className="h-[19px] w-[19px] text-[var(--hist-ink)]" aria-hidden="true" />
              ) : (
                <FiMinusCircle className="h-[19px] w-[19px] text-[var(--ink-3)]" aria-hidden="true" />
              )}
            </div>
            <div className="sm:mt-2.5">
              <div className="text-[13.5px] font-semibold leading-tight text-[var(--ink)]">
                {step.title}
              </div>
              <div className={`mt-0.5 text-[12px] ${detailTone[step.state]}`}>{step.detail}</div>
            </div>
          </li>
        );
      })}
    </ol>
  );
}
