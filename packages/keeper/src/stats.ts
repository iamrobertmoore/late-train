// Totals for one market contract, read from chain: what was listed, how it settled, what was
// staked, and how the oracle's two reads compared.
import { VOID } from './config.ts';
import { fmtUsdc } from './pick.ts';

type Tagged = { tag: string };

export interface StatsMarket {
  event: Buffer | Uint8Array;
  status: Tagged;
  staked: bigint;
  outcome?: bigint | null;
}

export interface StatsEvent {
  status: Tagged;
  refusals: number;
  /** The reads on chain, by reporter. Kept after a decision; cleared only when reads disagree. */
  reads: [string, { value: bigint; observed_at: bigint }][];
}

export interface Stats {
  contracts: { market: string; oracle: string };
  generatedAt: string;
  markets: {
    listed: number;
    open: number;
    settledLate: number;
    settledOnTime: number;
    /** The oracle said the train did not run or call: stakes refunded. */
    void: number;
    /** No outcome 6 hours after closing: stakes refunded. */
    expired: number;
  };
  /** USDC staked across all markets, as a decimal string. */
  stakedUsdc: string;
  oracle: {
    /** Reads the oracle refused (stale, early, from the future, or the two disagreed), across these events. */
    refusals: number;
    eventsWithRefusals: number;
    /** Events with a decided outcome. */
    decided: number;
    /** Decided events whose two reads were the same to the second. */
    identical: number;
    /** Decided events whose reads differed but stayed within the oracle's tolerance. */
    withinTolerance: number;
    toleranceSeconds: number;
    /** identical / decided, 0 to 1 (null when nothing is decided). */
    identicalRate: number | null;
    /** Largest gap between two reads of a decided arrival, seconds. */
    maxGapSeconds: number | null;
  };
}

export interface StatsInput {
  market: string;
  oracle: string;
  tolerance: bigint;
  markets: StatsMarket[];
  /** By event id, hex. */
  events: Map<string, StatsEvent>;
  now?: Date;
}

export function aggregateStats(i: StatsInput): Stats {
  const m = { listed: i.markets.length, open: 0, settledLate: 0, settledOnTime: 0, void: 0, expired: 0 };
  let staked = 0n;
  const seen = new Set<string>();
  const o = { refusals: 0, eventsWithRefusals: 0, decided: 0, identical: 0, withinTolerance: 0, maxGap: null as bigint | null };
  for (const mk of i.markets) {
    staked += BigInt(mk.staked);
    switch (mk.status.tag) {
      case 'Open':
        m.open++;
        break;
      case 'SettledLate':
        m.settledLate++;
        break;
      case 'SettledOnTime':
        m.settledOnTime++;
        break;
      case 'Void':
        // `settle` on a VOID outcome records it; `expire` leaves the outcome empty.
        if (mk.outcome !== undefined && mk.outcome !== null && BigInt(mk.outcome) === VOID) m.void++;
        else m.expired++;
        break;
    }
    const hex = Buffer.from(mk.event).toString('hex');
    if (seen.has(hex)) continue;
    seen.add(hex);
    const ev = i.events.get(hex);
    if (!ev) continue;
    o.refusals += ev.refusals;
    if (ev.refusals > 0) o.eventsWithRefusals++;
    if (ev.status.tag !== 'Final' && ev.status.tag !== 'Proposed') continue;
    o.decided++;
    const vals = ev.reads.map(([, r]) => BigInt(r.value));
    if (vals.length < 2) continue;
    if (vals.includes(VOID)) {
      if (vals.every((v) => v === VOID)) o.identical++;
      continue;
    }
    const lo = vals.reduce((a, b) => (b < a ? b : a));
    const hi = vals.reduce((a, b) => (b > a ? b : a));
    const gap = hi - lo;
    if (o.maxGap === null || gap > o.maxGap) o.maxGap = gap;
    if (gap === 0n) o.identical++;
    else if (gap <= i.tolerance) o.withinTolerance++;
  }
  return {
    contracts: { market: i.market, oracle: i.oracle },
    generatedAt: (i.now ?? new Date()).toISOString(),
    markets: m,
    stakedUsdc: fmtUsdc(staked),
    oracle: {
      refusals: o.refusals,
      eventsWithRefusals: o.eventsWithRefusals,
      decided: o.decided,
      identical: o.identical,
      withinTolerance: o.withinTolerance,
      toleranceSeconds: Number(i.tolerance),
      identicalRate: o.decided ? Math.round((o.identical / o.decided) * 1000) / 1000 : null,
      maxGapSeconds: o.maxGap === null ? null : Number(o.maxGap),
    },
  };
}

export function formatStats(s: Stats): string {
  const pct = (r: number | null) => (r === null ? 'n/a' : `${(r * 100).toFixed(1)}%`);
  const x = s.oracle;
  return [
    `market ${s.contracts.market}`,
    `oracle ${s.contracts.oracle}`,
    `markets listed      ${s.markets.listed}`,
    `  open              ${s.markets.open}`,
    `  settled late      ${s.markets.settledLate}`,
    `  settled on time   ${s.markets.settledOnTime}`,
    `  void (not run)    ${s.markets.void}`,
    `  expired           ${s.markets.expired}`,
    `total staked        ${s.stakedUsdc} USDC`,
    `oracle refusals     ${x.refusals} (on ${x.eventsWithRefusals} events)`,
    `decided events      ${x.decided}: ${x.identical} with identical reads, ${x.withinTolerance} within the ${x.toleranceSeconds} s tolerance`,
    `identical reads     ${pct(x.identicalRate)} of decided events; largest gap ${x.maxGapSeconds ?? 'n/a'} s`,
  ].join('\n');
}
