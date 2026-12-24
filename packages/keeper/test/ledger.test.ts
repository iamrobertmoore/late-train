import { xdr } from '@stellar/stellar-sdk';
import { describe, expect, it } from 'vitest';
import type { Chain } from '../src/chain.ts';
import { emptyState } from '../src/state.ts';
import { loadDeployment } from '../src/config.ts';
import { Keeper } from '../src/keeper.ts';
import { bytesKey, readEntries, storageKey, u64Key } from '../src/ledger.ts';

const dep = loadDeployment();
const keyOf = (i: number) => storageKey(dep.market, 'Market', u64Key(i));

/** Answers `getLedgerEntries` from a map of stored values, and notes how many keys each call asked for. */
function fakeServer(stored: Map<string, xdr.ScVal>, sizes: number[] = []) {
  return {
    getLedgerEntries: async (...keys: xdr.LedgerKey[]) => {
      sizes.push(keys.length);
      const entries = keys.flatMap((key) => {
        const v = stored.get(key.toXDR('base64'));
        return v ? [{ key, val: { contractData: () => ({ val: () => v }) } }] : [];
      });
      // The RPC does not promise the order asked for.
      return { entries: entries.reverse(), latestLedger: 1 } as never;
    },
  };
}

describe('contract storage reads', () => {
  it('asks for at most 200 keys a call and answers in the order asked, with gaps left empty', async () => {
    const stored = new Map<string, xdr.ScVal>();
    for (let i = 0; i < 450; i++) if (i !== 7) stored.set(keyOf(i).toXDR('base64'), xdr.ScVal.scvU32(i));
    const sizes: number[] = [];
    const seen: number[] = [];
    const vals = await readEntries(fakeServer(stored, sizes), Array.from({ length: 450 }, (_, i) => keyOf(i)), (d) => seen.push(d));
    expect(sizes).toEqual([200, 200, 50]);
    expect(seen.at(-1)).toBe(450);
    expect(vals).toHaveLength(450);
    expect(vals[7]).toBeUndefined();
    expect(vals.every((v, i) => i === 7 || v?.u32() === i)).toBe(true);
  });

  it('gives up on a permanent fault', async () => {
    const server = { getLedgerEntries: async () => { throw new Error('bad request'); } };
    await expect(readEntries(server as never, [keyOf(0)])).rejects.toThrow('bad request');
  });
});

describe('the stats command', () => {
  // Stored values stand in as numbers, and the fake specs turn each into the market or event it names.
  const markets = [
    { event: Buffer.alloc(32, 1), status: { tag: 'SettledLate' }, staked: 10_000_000n, outcome: 400n },
    { event: Buffer.alloc(32, 2), status: { tag: 'SettledOnTime' }, staked: 5_000_000n, outcome: 10n },
  ];
  const events = [
    { status: { tag: 'Final' }, refusals: 0, reads: new Map([['GA', { value: 400n, observed_at: 1n }], ['GB', { value: 400n, observed_at: 1n }]]) },
    { status: { tag: 'Final' }, refusals: 2, reads: new Map([['GA', { value: 10n, observed_at: 1n }], ['GB', { value: 40n, observed_at: 1n }]]) },
  ];
  const run = async (stored: Map<string, xdr.ScVal>, onContract: (id: number) => unknown) => {
    const spec = (rows: unknown[]) => ({ scValToNative: (v: xdr.ScVal) => rows[v.u32()] });
    const chain = {
      dep,
      server: fakeServer(stored),
      market: () => ({ spec: spec(markets) }),
      oracle: () => ({ spec: spec(events) }),
      readMarket: async (what: string) => (what === 'market_count' ? 2n : onContract(Number(what.split(' ')[1]))),
      readOracle: async () => ({ tolerance: 60n }),
    } as unknown as Chain;
    return new Keeper(chain, emptyState(dep.eventOracle, dep.market), '', { dryRun: true }).stats();
  };
  const stored = (ids: number[]) =>
    new Map([
      ...ids.map((i) => [keyOf(i).toXDR('base64'), xdr.ScVal.scvU32(i)] as const),
      ...markets.map((m, i) => [storageKey(dep.eventOracle, 'Event', bytesKey(m.event)).toXDR('base64'), xdr.ScVal.scvU32(i)] as const),
    ]);
  const never = (id: number) => { throw new Error(`market ${id} asked one at a time`); };

  it('counts every market and event from storage, without asking the contract for each', async () => {
    const s = await run(stored([0, 1]), never);
    expect(s.markets).toMatchObject({ listed: 2, settledLate: 1, settledOnTime: 1 });
    expect(s.stakedUsdc).toBe('1.5');
    expect(s.oracle).toMatchObject({ decided: 2, identical: 1, withinTolerance: 1, refusals: 2, maxGapSeconds: 30 });
  });

  it('asks the contract for a market the ledger read did not return, and fails if that fails', async () => {
    const asked: number[] = [];
    const s = await run(stored([0]), (id) => (asked.push(id), markets[id]));
    expect(asked).toEqual([1]);
    expect(s.markets.listed).toBe(2);
    await expect(run(stored([0]), never)).rejects.toThrow('market 1');
  });
});
