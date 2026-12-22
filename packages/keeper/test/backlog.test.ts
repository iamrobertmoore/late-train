import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { Keypair } from '@stellar/stellar-sdk';
import type { Candidate, RailSource } from 'rail-feed';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { Chain } from '../src/chain.ts';
import { Keeper } from '../src/keeper.ts';
import { emptyState, eventIdOf, subjectFor } from '../src/state.ts';

// On 22 Dec 2026 listing failed for five minutes on testnet. The keeper went on paying for
// oracle events, one per train it tried, then listed the whole backlog once listing worked.
describe('when listing fails', () => {
  beforeEach(() => vi.stubEnv('ADMIN_SECRET', Keypair.random().secret()));
  afterEach(() => vi.unstubAllEnvs());
  const now = Math.floor(Date.now() / 1000);
  const train = (n: number): Candidate => ({ rid: `20261222000000${n}`, trainid: `1A0${n}`, operator: 'Northern', operatorCode: 'NT', fromCrs: `A${n}A`, fromName: `Town ${n}`, destCrs: 'MAN', destName: 'Manchester Piccadilly', staLocal: '', sta: now + 1200, terminusCrs: 'MAN', terminates: false, dividing: false, cancelled: false });

  const setup = (o: { backlog: number; listingWorks: boolean }) => {
    const lists: string[] = [];
    const opens: string[] = [];
    let next = 0n;
    const reader = { marketCount: async () => 0 };
    const chain = {
      openCostXlm: async () => 1,
      readOracle: async () => ({}),
      writeOracle: async (what: string) => {
        opens.push(what);
        return { hash: 'o', result: eventIdOf(what.replace('open ', '')) };
      },
      writeMarket: async (what: string) => {
        lists.push(what);
        if (!o.listingWorks) throw new Error('over the maximum fee');
        return { hash: 'l', result: next++ };
      },
    } as unknown as Chain;
    const state = emptyState('C1', 'C2');
    for (let i = 0; i < o.backlog; i++) {
      const c = train(i);
      const subject = subjectFor(c.rid, c.destCrs);
      state.pending[eventIdOf(subject).toString('hex')] = { subject, openTx: 'o', candidate: c };
    }
    const k = new Keeper(chain, state, join(mkdtempSync(join(tmpdir(), 'keeper-')), 's.json'), { stations: ['MAN'] });
    const inner = k as unknown as { reader: () => unknown; seedRoute: () => Promise<void>; vet: () => Promise<null>; marketplaceSource: Partial<RailSource> };
    inner.reader = () => reader;
    inner.seedRoute = async () => {};
    inner.vet = async () => null;
    inner.marketplaceSource = { upcomingArrivals: async () => [5, 6, 7].map(train) };
    return { k, state, lists, opens };
  };

  it('lists no more of a backlog than it needs, and opens nothing new meanwhile', async () => {
    const { k, state, lists, opens } = setup({ backlog: 5, listingWorks: true });
    await k.open(2);
    expect(lists).toHaveLength(2);
    expect(opens).toEqual([]);
    expect(Object.keys(state.pending)).toHaveLength(3);
  });

  it('tries one waiting listing a pass and pays for no more oracle events', async () => {
    const { k, state, lists, opens } = setup({ backlog: 3, listingWorks: false });
    await k.open(2);
    expect(lists).toHaveLength(1);
    expect(opens).toEqual([]);
    expect(Object.keys(state.pending)).toHaveLength(3);
  });

  it('stops a pass at the first listing that fails', async () => {
    const { k, lists, opens } = setup({ backlog: 0, listingWorks: false });
    await k.open(2);
    expect(opens).toHaveLength(1);
    expect(lists).toHaveLength(1);
  });

  it('opens as many as it needs when listing works', async () => {
    const { k, state, opens } = setup({ backlog: 0, listingWorks: true });
    await k.open(2);
    expect(opens).toHaveLength(2);
    expect(state.pending).toEqual({});
  });
});
