import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

export const REPO_ROOT = fileURLToPath(new URL('../../../', import.meta.url));

export interface Deployment {
  network: string;
  rpcUrl: string;
  networkPassphrase: string;
  usdc: string;
  eventOracle: string;
  market: string;
  /** Pay-on-arrival escrow (optional): the keeper releases its decided deals. */
  arrivalEscrow?: string;
  /** The first market contract, used until 16:36 UTC on 21 Dec 2026. Its market ids start from 0 too. */
  marketV1?: string;
  reporters: string[];
  admin: string;
}

export function loadDeployment(path = join(REPO_ROOT, 'deployments', 'testnet.json')): Deployment {
  return JSON.parse(readFileSync(path, 'utf8')) as Deployment;
}

export const statePath = () => process.env.KEEPER_STATE ?? join(REPO_ROOT, '.keeper', 'testnet.json');

/**
 * Large stations where many trains call and go on. A station's departure board lists those
 * trains with their arrival there, so both sources can read them.
 */
export const STATIONS = [
  'BHM', 'MAN', 'LDS', 'YRK', 'NCL', 'RDG', 'CRE', 'BRI', 'SHF', 'PRE', 'DON', 'PBO', 'MKC',
  'LEI', 'CLJ', 'LBG', 'ECR', 'GTW', 'STP', 'EDB', 'SOU', 'WFJ', 'DBY', 'CDF', 'SRA', 'WVH',
];

export const OPEN_DEFAULTS = {
  max: 6,
  minMinutes: 10,
  maxMinutes: 40,
  /** Markets kept open on trains due hours ahead, on top of `max`, and how far ahead those are looked for: into tomorrow, so a venue can ask the day before. */
  later: 8,
  /**
   * Trains to one station at mealtimes, kept open on top of those. A restaurant's link names a station and a time, so
   * somewhere there has to be a train that fits one.
   */
  mealStation: 'ECR',
  meals: 4,
  laterMinMinutes: 120,
  laterMaxMinutes: 26 * 60,
  /** Trains hours ahead are searched for, and markets on them checked for early closing, at most this often. */
  laterEverySeconds: 10 * 60,
  /** Oracle reads observed before scheduled arrival minus this are refused. */
  notBeforeSeconds: 15 * 60,
  /** Staking closes this long before scheduled arrival. */
  closeBeforeSeconds: 2 * 60,
  /** "Late" means at least this many seconds after the scheduled arrival. */
  lateAfterSeconds: 300,
  /**
   * List no train already forecast this late. Prices come from the route's history and are fixed at listing,
   * so a train known to be running late would be on sale at the price of an ordinary one.
   */
  forecastLateSeconds: 3 * 60,
  /** Stop reading a train this long after its scheduled arrival if no source has an outcome. */
  giveUpSeconds: 6 * 3600,
  /**
   * Open no train while the oracle entry for one costs more than this many XLM (env `KEEPER_MAX_OPEN_XLM`).
   * It cost 0.3 on 21 Dec 2026 and 20 the next morning, once testnet held more state than its target.
   * The listing itself costs about half as much again. Reports and settlements are never held back.
   */
  maxOpenXlm: 40,
};

/** i128::MIN, the oracle's "did not happen" value. */
export const VOID = -(2n ** 127n);

/** USDC on Stellar has 7 decimals. */
export const USDC_UNIT = 10_000_000n;
