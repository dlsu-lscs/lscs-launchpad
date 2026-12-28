import type { IdentityPrincipal, IdentityProviderMode } from '@lscs-launchpad/shared';

export class IdentityUnavailableError extends Error {
  constructor(message = 'Identity provider is temporarily unavailable.') {
    super(message);
    this.name = 'IdentityUnavailableError';
  }
}

export type IdentityHealthResult = {
  ok: boolean;
  provider: IdentityProviderMode;
  reason?: string;
};

/**
 * Typed boundary isolating Launchpad from LSCS Core versions and test fixtures.
 * Callers MUST pass `{ fresh: true }` on privileged mutations (fail closed on error).
 */
export interface IdentityPort {
  readonly mode: IdentityProviderMode;
  lookupByEmail(email: string, options?: { fresh?: boolean }): Promise<IdentityPrincipal | null>;
  checkHealth(): Promise<IdentityHealthResult>;
}
