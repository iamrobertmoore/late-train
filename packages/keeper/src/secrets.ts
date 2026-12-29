// Signing keys are read at run time only, from the environment variables in .env.example.
// They are held in memory, never written to disk and never logged.
import { execFileSync } from 'node:child_process';
import { Keypair } from '@stellar/stellar-sdk';

export type Role = 'admin' | 'a' | 'b' | 'backer';

const ENV: Record<Role, string> = { admin: 'ADMIN_SECRET', a: 'REPORTER_A_SECRET', b: 'REPORTER_B_SECRET', backer: 'BACKER_SECRET' };
const IDENTITY: Record<Role, string> = { admin: 'deployer', a: 'reporter-a', b: 'reporter-b', backer: 'treasury' };

const cache = new Map<string, Keypair>();

/** The Stellar CLI that reads a key when no environment variable holds it. Undefined unless `ST_BIN` is set. */
export const stBin = (): string | undefined => process.env.ST_BIN || undefined;

/** The keypair for a role, or for a named CLI identity with `identity`. */
export function keypair(role: Role, identity?: string): Keypair {
  const id = identity ?? IDENTITY[role];
  const key = `${role}:${id}`;
  const hit = cache.get(key);
  if (hit) return hit;
  let secret = identity ? undefined : process.env[ENV[role]];
  const st = secret ? undefined : stBin();
  if (!secret && !st) throw new Error(`no key for ${role}: set ${ENV[role]}`);
  if (!secret && st) {
    try {
      secret = execFileSync(st, ['keys', 'secret', id], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] }).trim();
    } catch {
      throw new Error(`no key for ${role}: set ${ENV[role]} or make identity "${id}" available to ${st}`);
    }
  }
  let kp: Keypair;
  try {
    kp = Keypair.fromSecret(secret!);
  } catch {
    throw new Error(`the key for ${role} is not a valid Stellar secret`);
  }
  cache.set(key, kp);
  return kp;
}
