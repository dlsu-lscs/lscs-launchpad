import type { DeploymentIntent, IdentityPrincipal, ServiceDescriptor } from '@lscs-launchpad/shared';
import { AppError } from '../http/errors.ts';

function hasAnyRole(principal: IdentityPrincipal, allowed: ReadonlyArray<string>): boolean {
  return principal.launchpadRoles.some((r) => allowed.includes(r));
}

function isEntitledToTeam(principal: IdentityPrincipal, team: string): boolean {
  if (principal.launchpadRoles.includes('admin')) return true;
  return principal.teams.includes(team);
}

/** Default-deny: requires at least one explicit Launchpad role (Core membership alone fails). */
export function assertLaunchpadAccess(principal: IdentityPrincipal): void {
  if (principal.launchpadRoles.length === 0) {
    throw new AppError(
      403,
      'FORBIDDEN',
      'Core membership alone does not grant Launchpad access. Assign an explicit Launchpad role.'
    );
  }
}

export function canReadTeamResource(principal: IdentityPrincipal, team: string): boolean {
  return principal.launchpadRoles.length > 0 && isEntitledToTeam(principal, team);
}

export function assertCanReadTeamResource(principal: IdentityPrincipal, team: string): void {
  assertLaunchpadAccess(principal);
  if (!isEntitledToTeam(principal, team)) {
    throw new AppError(403, 'FORBIDDEN', `Actor is not entitled to view resources for team "${team}".`);
  }
}

export function assertCanCreateIntent(principal: IdentityPrincipal, service: ServiceDescriptor): void {
  assertLaunchpadAccess(principal);
  if (!hasAnyRole(principal, ['requester', 'admin'])) {
    throw new AppError(403, 'FORBIDDEN', 'Requester or admin Launchpad role is required to create deployment intents.');
  }
  if (!isEntitledToTeam(principal, service.ownerTeam)) {
    throw new AppError(403, 'FORBIDDEN', `Actor is not entitled to request deployments for team "${service.ownerTeam}".`);
  }
}

export function assertCanApproveIntent(
  principal: IdentityPrincipal,
  service: ServiceDescriptor,
  intent: DeploymentIntent,
  expectedIntentSha256: string
): void {
  assertLaunchpadAccess(principal);
  if (!hasAnyRole(principal, ['reviewer', 'admin'])) {
    throw new AppError(403, 'FORBIDDEN', 'Reviewer or admin Launchpad role is required to approve deployment intents.');
  }
  if (!isEntitledToTeam(principal, service.ownerTeam)) {
    throw new AppError(403, 'FORBIDDEN', `Actor is not entitled to review deployments for team "${service.ownerTeam}".`);
  }
  if (principal.id === intent.requestedById) {
    throw new AppError(403, 'SELF_APPROVAL_DENIED', 'Self-approval is prohibited. Independent qualified review is required.');
  }
  if (expectedIntentSha256 !== intent.intentSha256) {
    throw new AppError(
      409,
      'INTENT_HASH_MISMATCH',
      'Reviewed intent hash does not match the current immutable intent.'
    );
  }
}

export function assertCanDispatchOrReconcile(principal: IdentityPrincipal, service: ServiceDescriptor): void {
  assertLaunchpadAccess(principal);
  if (!hasAnyRole(principal, ['reviewer', 'admin'])) {
    throw new AppError(
      403,
      'FORBIDDEN',
      'Reviewer or admin Launchpad role is required to dispatch or reconcile deployments.'
    );
  }
  if (!isEntitledToTeam(principal, service.ownerTeam)) {
    throw new AppError(403, 'FORBIDDEN', `Actor is not entitled to operate deployments for team "${service.ownerTeam}".`);
  }
}
