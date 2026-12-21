// Signing keys are read at run time only: from an env var, or else from the project's
// Stellar CLI config. They are held in memory, never written to disk and never logged.
import { execFileSync } from 'node:child_process';
import { join } from 'node:path';
import { Keypair } from '@stellar/stellar-sdk';
import { REPO_ROOT } from './config.ts';

export type Role = 'admin' | 'a' | 'b' | 'backer';

const ENV: Record<Role, string> = { admin: 'ADMIN_SECRET', a: 'REPORTER_A_SECRET', b: 'REPORTER_B_SECRET', backer: 'BACKER_SECRET' };
const IDENTITY: Record<Role, string> = { admin: 'deployer', a: 'reporter-a', b: 'reporter-b', backer: 'treasury' };

const cache = new Map<string, Keypair>();

export const stBin = () => process.env.ST_BIN ?? join(REPO_ROOT, '..', 'working', 'bin', 'st');

/** The keypair for a role, or for a named CLI identity with `identity`. */
export function keypair(role: Role, identity?: string): Keypair {
  const id = identity ?? IDENTITY[role];
  const key = `${role}:${id}`;
  const hit = cache.get(key);
  if (hit) return hit;
  let secret = identity ? undefined : process.env[ENV[role]];
  if (!secret) {
    try {
      secret = execFileSync(stBin(), ['keys', 'secret', id], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] }).trim();
    } catch {
      throw new Error(`no key for ${role}: set ${ENV[role]} or make identity "${id}" available to ${stBin()}`);
    }
  }
  let kp: Keypair;
  try {
    kp = Keypair.fromSecret(secret);
  } catch {
    throw new Error(`the key for ${role} is not a valid Stellar secret`);
  }
  cache.set(key, kp);
  return kp;
}
