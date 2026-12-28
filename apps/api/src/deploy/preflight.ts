import type {
  DeploymentIntent,
  PreflightCheckItem,
  PreflightInput,
  PreflightReport,
  ServiceDescriptor,
} from '@lscs-launchpad/shared';

/**
 * Pure, fail-closed preflight checks for config key presence (never values),
 * single-writer auto-deploy discipline, route policy & collision, and target match.
 */
export function runPreflight(
  service: ServiceDescriptor,
  intent: DeploymentIntent,
  input: PreflightInput
): PreflightReport {
  const presentSet = new Set(input.presentConfigKeys.map((k) => k.trim()));
  const missingKeys = service.requiredConfigKeys.filter((k) => !presentSet.has(k));

  const targetMatchOk = intent.repo === service.repo && intent.environment === service.environment;
  const requestedFqdn = (input.requestedFqdn ?? service.fqdnPolicy).trim().toLowerCase();
  const expectedFqdn = service.fqdnPolicy.trim().toLowerCase();
  const fqdnMatches = requestedFqdn === expectedFqdn;

  let routeCollisionOwner: string | null = null;
  if (input.activeRoutes) {
    for (const [route, ownerServiceId] of Object.entries(input.activeRoutes)) {
      if (route.trim().toLowerCase() === requestedFqdn && ownerServiceId !== service.id) {
        routeCollisionOwner = ownerServiceId;
        break;
      }
    }
  }

  const checks: PreflightCheckItem[] = [
    {
      check: 'target_match',
      ok: targetMatchOk,
      detail: targetMatchOk
        ? `Intent repo (${intent.repo}) and environment (${intent.environment}) match registered service target.`
        : `Intent target (${intent.repo} / ${intent.environment}) diverges from service target (${service.repo} / ${service.environment}).`,
    },
    {
      check: 'config_keys',
      ok: missingKeys.length === 0,
      detail:
        missingKeys.length === 0
          ? `All ${service.requiredConfigKeys.length} required config key name(s) present (values never read or logged).`
          : `Missing required config key name(s): ${missingKeys.join(', ')}.`,
    },
    {
      check: 'single_writer_auto_deploy',
      ok: service.autoDeployDisabled,
      detail: service.autoDeployDisabled
        ? 'Competing Git/webhook autoDeploy is disabled for this slot (single-writer enforced).'
        : 'autoDeploy must be disabled on this target slot before governed Launchpad dispatch.',
    },
    {
      check: 'route_policy',
      ok: fqdnMatches && routeCollisionOwner === null,
      detail: !fqdnMatches
        ? `Requested hostname (${requestedFqdn}) does not match approved fqdnPolicy (${expectedFqdn}).`
        : routeCollisionOwner !== null
          ? `Route collision: ${requestedFqdn} is already bound to service "${routeCollisionOwner}".`
          : `Hostname ${expectedFqdn} matches approved policy with no detected collision.`,
    },
  ];

  return {
    ok: checks.every((c) => c.ok),
    checkedAt: new Date().toISOString(),
    missingKeys,
    routeCollisionOwner,
    checks,
  };
}
