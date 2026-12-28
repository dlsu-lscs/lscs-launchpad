import type { IdentityPrincipal } from '@lscs-launchpad/shared';
import type { IdentityHealthResult, IdentityPort } from './port.ts';

/**
 * Synthetic nonproduction personas ONLY (zero real member data).
 * Forbidden when NODE_ENV=production (enforced by loadConfig()).
 */
const FIXTURE_PRINCIPALS: ReadonlyArray<IdentityPrincipal> = Object.freeze([
  {
    id: '11111111-1111-4111-8111-111111111101',
    email: 'alice.requester@dlsu.edu.ph',
    fullName: 'Alice Requester (Synthetic)',
    positionId: 'JO',
    committeeId: 'SI',
    divisionId: 'TECH',
    coreRoles: ['member'],
    launchpadRoles: ['requester'],
    teams: ['reference-team'],
    provider: 'fixture',
  },
  {
    id: '11111111-1111-4111-8111-111111111102',
    email: 'bob.reviewer@dlsu.edu.ph',
    fullName: 'Bob Reviewer (Synthetic)',
    positionId: 'VP',
    committeeId: 'SI',
    divisionId: 'TECH',
    coreRoles: ['member', 'admin'],
    launchpadRoles: ['reviewer', 'admin'],
    teams: ['reference-team', 'other-team'],
    provider: 'fixture',
  },
  {
    id: '11111111-1111-4111-8111-111111111103',
    email: 'carol.other@dlsu.edu.ph',
    fullName: 'Carol Other Team (Synthetic)',
    positionId: 'CT',
    committeeId: 'DI',
    divisionId: 'TECH',
    coreRoles: ['member'],
    launchpadRoles: ['requester'],
    teams: ['other-team'],
    provider: 'fixture',
  },
  {
    id: '11111111-1111-4111-8111-111111111104',
    email: 'member.only@dlsu.edu.ph',
    fullName: 'Core Member Only (Synthetic)',
    positionId: 'MEM',
    committeeId: null,
    divisionId: null,
    coreRoles: ['member'],
    launchpadRoles: [],
    teams: [],
    provider: 'fixture',
  },
]);

export class FixtureIdentityProvider implements IdentityPort {
  readonly mode = 'fixture' as const;
  private readonly byEmail = new Map<string, IdentityPrincipal>();

  constructor(principals: ReadonlyArray<IdentityPrincipal> = FIXTURE_PRINCIPALS) {
    for (const p of principals) {
      this.byEmail.set(p.email.toLowerCase(), p);
    }
  }

  async lookupByEmail(email: string): Promise<IdentityPrincipal | null> {
    const clean = email.trim().toLowerCase();
    return this.byEmail.get(clean) ?? null;
  }

  async checkHealth(): Promise<IdentityHealthResult> {
    return { ok: true, provider: 'fixture' };
  }
}
