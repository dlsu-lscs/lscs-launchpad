/**
 * Product glossary and plain-English UI copy/state contract.
 * Internal API identifiers, error codes, and raw audit event types are preserved
 * unchanged for authorization, verification, and diagnostic integrity.
 */

export const COPY = {
  brand: {
    servicesTitle: 'Services',
    servicesSubtitle:
      'Discover registered LSCS services, their owners, and release readiness.',
    servicesReadinessNote:
      'Readiness is verified per release. Not verified does not mean unhealthy.',
    deploymentsTitle: 'Deployments',
    deploymentsSubtitle:
      'Track deployment requests, independent reviews, and readiness evidence.',
  },
  hold: {
    shortLabel: 'Automated deployment is on hold',
    bannerTitle: 'Automated deployment on hold',
    deploymentListNote:
      'Automated deployment is on hold. Approved requests do not deploy automatically.',
    requestNote:
      'Automated deployment is on hold. Submitting creates a request for review and does not start deployment.',
    approvedNote:
      'This request passed independent review. No deployment has occurred because automated dispatch is held.',
    actionHoldNotice:
      'Automated deployment dispatch and reconciliation are disabled under the active security hold. Preflight checks, independent review, and audit records remain available.',
  },
  request: {
    helper:
      'Identify the exact revision and artifact for independent review. Submitting records the request and does not start deployment.',
    commitHint: 'Use the full 40-character hexadecimal Git commit SHA.',
    digestHint: 'Format: sha256: followed by 64 hexadecimal characters.',
    reviewDescription:
      'Verify the exact service, environment, commit SHA, and image digest before recording this request. No deployment starts on submit.',
  },
  footer: {
    brand: 'LSCS Launchpad · From idea to deployment',
    hold: 'Automated deployment on hold · Independent review active',
    dokploy: 'Independent review and readiness verification active',
    fixture: 'Nonproduction sandbox · Zero live infrastructure calls',
  },
  auth: {
    sessionUnavailable:
      'Your session or deployment mode could not be verified. Sensitive actions are disabled until verification succeeds.',
  },
} as const;

const AUDIT_LABELS: Readonly<Record<string, { title: string; subtitle: string; tone: 'done' | 'failed' | 'warn' | 'info' }>> = {
  'intent.created': {
    title: 'Deployment request recorded',
    subtitle: 'Immutable SHA-256 request locked for review',
    tone: 'done',
  },
  'intent.preflight_passed': {
    title: 'Preflight checks passed',
    subtitle: 'Required configuration key names and route eligibility verified',
    tone: 'done',
  },
  'intent.preflight_failed': {
    title: 'Preflight checks failed',
    subtitle: 'Missing configuration keys or route conflict detected',
    tone: 'failed',
  },
  'intent.approved': {
    title: 'Independent review approved',
    subtitle: 'Exact request hash approved by an independent reviewer',
    tone: 'done',
  },
  'intent.rejected': {
    title: 'Deployment request rejected',
    subtitle: 'Request closed without dispatch',
    tone: 'failed',
  },
  'intent.dispatched': {
    title: 'Deployment dispatched',
    subtitle: 'Dispatched to executor with correlation ID',
    tone: 'done',
  },
  'intent.dispatch_failed': {
    title: 'Dispatch failed',
    subtitle: 'Executor reported a failure before readiness verification',
    tone: 'failed',
  },
  'intent.dispatch_unknown_reconcile': {
    title: 'Dispatch outcome uncertain — reconciliation required',
    subtitle: 'Blind retry blocked until executor history is inspected',
    tone: 'warn',
  },
  'intent.reconciled_confirmed_running': {
    title: 'Execution reconciled as running',
    subtitle: 'Ready for independent readiness verification',
    tone: 'done',
  },
  'intent.reconciled_confirmed_failed': {
    title: 'Execution reconciled as failed',
    subtitle: 'Active release lock cleared after confirmed failure',
    tone: 'failed',
  },
  'intent.readiness_checked': {
    title: 'Readiness verification recorded',
    subtitle: 'Observed service identity, revision, and probe evidence logged',
    tone: 'info',
  },
};

export function describeAuditEvent(eventType: string): {
  title: string;
  subtitle: string;
  tone: 'done' | 'failed' | 'warn' | 'info';
} {
  const mapped = AUDIT_LABELS[eventType];
  if (mapped) return mapped;
  const readable = eventType
    .replace(/^intent\./, '')
    .replace(/[._-]+/g, ' ')
    .trim();
  const title = readable ? readable.charAt(0).toUpperCase() + readable.slice(1) : eventType;
  return {
    title,
    subtitle: 'Recorded server audit event',
    tone: 'info',
  };
}
