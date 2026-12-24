// Signing keys are read at run time only, from the environment variables in .env.example.
// They are held in memory, never written to disk and never logged.
import { execFileSync } from 'node:child_process';
import { existsSync } from 'node:fs';
import { join } from 'node:path';
import { Keypair } from '@stellar/stellar-sdk';
import { REPO_ROOT } from './config.ts';

export type Role = 'admin' | 'a' | 'b' | 'backer';

const ENV: Record<Role, string> = { admin: 'ADMIN_SECRET', a: 'REPORTER_A_SECRET', b: 'REPORTER_B_SECRET', backer: 'BACKER_SECRET' };
const IDENTITY: Record<Role, string> = { admin: 'deployer', a: 'reporter-a', b: 'reporter-b', backer: 'treasury' };

const cache = new Map<string, Keypair>();

/** Where I keep my own testnet keys: a Stellar CLI wrapper outside this repository. */
const AUTHORS_ST = join(REPO_ROOT, '..', 'working', 'bin', 'st');

/**
 * The command that reads a key when no environment variable holds it: `ST_BIN` if you set it, or my own
 * wrapper on my own machine. In any other clone that file does not exist, so nothing is run and this
 * is undefined.
 */
export const stBin = (): string | undefined => process.env.ST_BIN ?? (existsSync(AUTHORS_ST) ? AUTHORS_ST : undefined);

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
