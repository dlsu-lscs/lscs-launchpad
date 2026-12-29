import { z } from 'zod';
import type { IdentityPrincipal, LaunchpadRole } from '@lscs-launchpad/shared';
import { IdentityUnavailableError } from './port.ts';
import type { IdentityHealthResult, IdentityPort } from './port.ts';

/**
 * Strict schema matching dlsu-lscs/lscs-core@dev (Rust v3.0.0-alpha.1) POST /member response.
 * Extra/unexpected upstream fields are stripped automatically.
 */
const CoreV3MemberResponseSchema = z.object({
  id: z.string().uuid(),
  email: z.string().email(),
  full_name: z.string().min(1),
  position_id: z.string().min(1),
  committee_id: z.string().min(1).nullable().default(null),
  division_id: z.string().min(1).nullable().default(null),
  roles: z.array(z.string()).default([]),
});

const ROLE_MAP: Readonly<Record<string, LaunchpadRole>> = Object.freeze({
  requester: 'requester',
  reviewer: 'reviewer',
  admin: 'admin',
  'launchpad:requester': 'requester',
  'launchpad:reviewer': 'reviewer',
  'launchpad:admin': 'admin',
});

/**
 * Extracts explicit Launchpad app roles ONLY — generic Core membership NEVER implies deploy rights.
 */
function mapLaunchpadRoles(coreRoles: ReadonlyArray<string>): LaunchpadRole[] {
  const mapped = new Set<LaunchpadRole>();
  for (const raw of coreRoles) {
    const role = ROLE_MAP[raw.trim().toLowerCase()];
    if (role) mapped.add(role);
  }
  return [...mapped];
}

/**
 * Builds an explicit, default-deny team resolver from validated configuration.
 * Matches exact Core role strings (case-insensitive) and `committee:<id>` keys.
 */
export function createCoreV3TeamResolver(
  teamMap: Readonly<Record<string, ReadonlyArray<string>>>
): (member: { committeeId: string | null; roles: string[] }) => string[] {
  const normalized = new Map<string, ReadonlyArray<string>>();
  for (const [k, teams] of Object.entries(teamMap)) {
    normalized.set(k.trim().toLowerCase(), teams);
  }
  if (normalized.size === 0) return () => [];

  return (member) => {
    const out = new Set<string>();
    if (member.committeeId) {
      const byCommittee = normalized.get(`committee:${member.committeeId.trim().toLowerCase()}`);
      if (byCommittee) for (const t of byCommittee) out.add(t);
    }
    for (const rawRole of member.roles) {
      const byRole = normalized.get(rawRole.trim().toLowerCase());
      if (byRole) for (const t of byRole) out.add(t);
    }
    return [...out];
  };
}

export class CoreV3IdentityProvider implements IdentityPort {
  readonly mode = 'core-v3' as const;
  private readonly baseUrl: string;
  private readonly apiKey: string;
  private readonly timeoutMs: number;
  private readonly teamResolver: (member: { committeeId: string | null; roles: string[] }) => string[];

  constructor(options: {
    baseUrl: string;
    apiKey: string;
    timeoutMs?: number;
    teamResolver?: (member: { committeeId: string | null; roles: string[] }) => string[];
  }) {
    this.baseUrl = options.baseUrl.replace(/\/+$/, '');
    this.apiKey = options.apiKey;
    this.timeoutMs = options.timeoutMs ?? 5000;
    // Default deny: no implicit team entitlement until explicitly configured per Core app contract.
    this.teamResolver = options.teamResolver ?? (() => []);
  }

  async lookupByEmail(email: string, _options?: { fresh?: boolean }): Promise<IdentityPrincipal | null> {
    const cleanEmail = email.trim().toLowerCase();
    if (!cleanEmail.endsWith('@dlsu.edu.ph')) return null;

    let res: Response;
    try {
      res = await fetch(`${this.baseUrl}/member`, {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${this.apiKey}`,
          'Content-Type': 'application/json',
          Accept: 'application/json',
        },
        body: JSON.stringify({ email: cleanEmail }),
        redirect: 'error',
        signal: AbortSignal.timeout(this.timeoutMs),
      });
    } catch {
      throw new IdentityUnavailableError('LSCS Core v3 lookup failed or timed out.');
    }

    if (res.status === 404) {
      return null;
    }

    if (!res.ok) {
      throw new IdentityUnavailableError(`LSCS Core v3 returned unexpected HTTP ${res.status}.`);
    }

    let json: unknown;
    try {
      json = await res.json();
    } catch {
      throw new IdentityUnavailableError('LSCS Core v3 returned invalid JSON.');
    }

    const parsed = CoreV3MemberResponseSchema.safeParse(json);
    if (!parsed.success) {
      throw new IdentityUnavailableError('LSCS Core v3 response did not match expected ToolMember contract.');
    }

    const m = parsed.data;
    if (!m.email.toLowerCase().endsWith('@dlsu.edu.ph')) {
      return null;
    }

    return {
      id: m.id,
      email: m.email.toLowerCase(),
      fullName: m.full_name,
      positionId: m.position_id,
      committeeId: m.committee_id,
      divisionId: m.division_id,
      coreRoles: m.roles,
      launchpadRoles: mapLaunchpadRoles(m.roles),
      teams: this.teamResolver({ committeeId: m.committee_id, roles: m.roles }),
      provider: 'core-v3',
    };
  }

  /**
   * Probes GET /health on the configured Core endpoint.
   * Core v3 returns 200 OK; legacy Go Core v1 returns 400 (JWT error) and fails closed here.
   */
  async checkHealth(): Promise<IdentityHealthResult> {
    try {
      const res = await fetch(`${this.baseUrl}/health`, {
        method: 'GET',
        redirect: 'error',
        signal: AbortSignal.timeout(3000),
      });
      if (!res.ok) {
        return {
          ok: false,
          provider: 'core-v3',
          reason: `Core /health returned HTTP ${res.status} (expected 200 from Core v3; legacy Core v1 rejected).`,
        };
      }
      return { ok: true, provider: 'core-v3' };
    } catch {
      return { ok: false, provider: 'core-v3', reason: 'Core /health unreachable or timed out.' };
    }
  }
}
