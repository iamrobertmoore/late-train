import { describe, expect, it } from 'vitest';
import { VOID } from '../src/config.ts';
import { aggregateStats, formatStats, type StatsEvent, type StatsMarket } from '../src/stats.ts';

const ev = (n: number) => Buffer.alloc(32, n);
const hex = (n: number) => ev(n).toString('hex');
const tag = (t: string) => ({ tag: t });
const reads = (...vs: bigint[]): StatsEvent['reads'] => vs.map((v, i) => [`G${i}`, { value: v, observed_at: 1000n }]);

describe('stats from chain data', () => {
  const markets: StatsMarket[] = [
    { event: ev(1), status: tag('SettledLate'), staked: 20_000_000n, outcome: 420n },
    { event: ev(2), status: tag('SettledOnTime'), staked: 5_000_000n, outcome: 30n },
    { event: ev(3), status: tag('SettledOnTime'), staked: 0n, outcome: 12n },
    { event: ev(4), status: tag('Void'), staked: 3_000_000n, outcome: VOID },
    { event: ev(5), status: tag('Void'), staked: 1_000_000n, outcome: null },
    { event: ev(6), status: tag('Open'), staked: 2_500_000n },
  ];
  const events = new Map<string, StatsEvent>([
    [hex(1), { status: tag('Final'), refusals: 1, reads: reads(420n, 420n) }],
    [hex(2), { status: tag('Final'), refusals: 0, reads: reads(30n, 75n) }],
    [hex(3), { status: tag('Final'), refusals: 0, reads: reads(12n, 12n) }],
    [hex(4), { status: tag('Final'), refusals: 0, reads: reads(VOID, VOID) }],
    [hex(5), { status: tag('Open'), refusals: 3, reads: [] }],
    [hex(6), { status: tag('Open'), refusals: 0, reads: reads(5n) }],
  ]);
  const s = aggregateStats({ market: 'CM', oracle: 'CO', tolerance: 60n, markets, events, now: new Date('2026-12-21T18:00:00Z') });

  it('counts markets by how they ended', () => {
    expect(s.markets).toEqual({ listed: 6, open: 1, settledLate: 1, settledOnTime: 2, void: 1, expired: 1 });
  });

  it('adds up stakes in USDC', () => {
    expect(s.stakedUsdc).toBe('3.15');
  });

  it('counts refusals and compares the two reads of each decided event', () => {
    expect(s.oracle).toEqual({
      refusals: 4,
      eventsWithRefusals: 2,
      decided: 4,
      identical: 3,
      withinTolerance: 1,
      toleranceSeconds: 60,
      identicalRate: 0.75,
      maxGapSeconds: 45,
    });
  });

  it('counts an event once when two markets share it', () => {
    const twice = aggregateStats({ market: 'CM', oracle: 'CO', tolerance: 60n, markets: [markets[0], markets[0]], events });
    expect(twice.markets.listed).toBe(2);
    expect(twice.oracle).toMatchObject({ refusals: 1, decided: 1, identical: 1 });
  });

  it('prints and serialises', () => {
    expect(formatStats(s)).toContain('settled late      1');
    expect(JSON.parse(JSON.stringify(s))).toMatchObject({ contracts: { market: 'CM', oracle: 'CO' }, generatedAt: '2026-12-21T18:00:00.000Z' });
  });

  it('has no rate when nothing is decided', () => {
    expect(aggregateStats({ market: 'CM', oracle: 'CO', tolerance: 60n, markets: [], events: new Map() }).oracle.identicalRate).toBeNull();
  });
});
