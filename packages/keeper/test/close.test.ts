import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { Keypair } from '@stellar/stellar-sdk';
import type { ArrivalRead } from 'rail-feed';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { Chain } from '../src/chain.ts';
import { Keeper } from '../src/keeper.ts';
import { whyClose } from '../src/pick.ts';
import { emptyState, type MarketRecord } from '../src/state.ts';

const base = { source: 'marketplace', readAt: 0, generatedAt: '' };
const pending = (eta?: number) => ({ ...base, state: 'pending', reason: 'expected', eta }) as ArrivalRead;
const arrived = { ...base, state: 'arrived', staLocal: '', ataLocal: '2026-12-24T09:01:00', ata: 0, delaySeconds: -240 } as ArrivalRead;
const cancelled = { ...base, state: 'did-not-happen', reason: 'cancelled' } as ArrivalRead;

describe('when a price is out of date', () => {
  const sta = 10_000;
  it('closes at a forecast of 3 minutes late, and not a second sooner', () => {
    expect(whyClose(pending(sta + 179), sta)).toBeNull();
    expect(whyClose(pending(sta + 180), sta)).toBe('forecast +3m00s');
  });
  it('closes on a train that is cancelled or has already arrived', () => {
    expect(whyClose(cancelled, sta)).toBe('cancelled');
    expect(whyClose(arrived, sta)).toBe('already arrived');
  });
  it('leaves a train alone when it is on time, early or has no forecast', () => {
    expect(whyClose(pending(sta), sta)).toBeNull();
    expect(whyClose(pending(sta - 600), sta)).toBeNull();
    expect(whyClose(pending(), sta)).toBeNull();
  });
});

describe('closing trains early', () => {
  beforeEach(() => vi.stubEnv('ADMIN_SECRET', Keypair.random().secret()));
  afterEach(() => vi.unstubAllEnvs());
  const now = Math.floor(Date.now() / 1000);
  const rec = (market: number, over: Partial<MarketRecord> = {}): MarketRecord => ({
    market, event: '', subject: '', rid: `r${market}`, fromCrs: 'AAA', destCrs: 'BBB', sta: now + 1200, closesAt: now + 1080, notBefore: now + 300,
    label: `train ${market}`, route: 'AAA-BBB', status: 'open', tx: { reports: [] }, ...over,
  });
  const setup = (records: MarketRecord[], read: (rid: string) => ArrivalRead) => {
    const closed: string[] = [];
    const looked: string[] = [];
    const chain = {
      writeMarket: async (what: string) => {
        if (what === 'close market 9') throw new Error('busy');
        closed.push(what);
        return { hash: 'h', result: null };
      },
      readMarket: async () => ({ closes_at: BigInt(now + 3) }),
    } as unknown as Chain;
    const state = emptyState('CO', 'CM');
    for (const r of records) state.markets[String(r.market)] = r;
    const k = new Keeper(chain, state, join(mkdtempSync(join(tmpdir(), 'keeper-')), 's.json'), { stations: [] });
    (k as unknown as { marketplaceSource: unknown }).marketplaceSource = {
      name: 'marketplace',
      arrival: async (rid: string) => {
        looked.push(rid);
        return read(rid);
      },
    };
    return { k, state, closed, looked };
  };

  it('closes the late one, records the new closing time, and does not close it twice', async () => {
    const { k, state, closed } = setup([rec(1), rec(2)], (rid) => pending(now + 1200 + (rid === 'r1' ? 900 : 0)));
    await k.closeEarly();
    await k.closeEarly();
    expect(closed).toEqual(['close market 1']);
    expect(state.markets['1']).toMatchObject({ closesAt: now + 3, status: 'open', tx: { close: 'h' } });
    expect(state.markets['2'].closesAt).toBe(now + 1080);
  });

  it('looks only at trains still taking stakes', async () => {
    const { k, looked } = setup([rec(1, { closesAt: now - 1 }), rec(2, { status: 'decided' }), rec(3, { closesAt: now + 20 }), rec(4)], () => pending());
    await k.closeEarly();
    expect(looked).toEqual(['r4']);
  });

  it('checks a train over an hour away every ten minutes, and every time once it is nearer', async () => {
    const due = (min: number) => ({ sta: now + min * 60, closesAt: now + min * 60 - 120 });
    const { k, looked } = setup([rec(1, due(240)), rec(2, due(65)), rec(3, due(59))], () => pending());
    const clock = vi.spyOn(Date, 'now');
    for (const min of [0, 1, 6, 9.9, 10, 11]) {
      clock.mockReturnValue((now + min * 60) * 1000);
      await k.closeEarly();
    }
    clock.mockRestore();
    const times = (rid: string) => looked.filter((r) => r === rid).length;
    expect([times('r1'), times('r2'), times('r3')]).toEqual([2, 5, 6]);
  });

  it('carries on past a feed error and a refused transaction, and tries again next time', async () => {
    const { k, state, closed } = setup([rec(8), rec(9), rec(10)], (rid) => {
      if (rid === 'r8') throw new Error('HTTP 500');
      return cancelled;
    });
    await k.closeEarly();
    expect(closed).toEqual(['close market 10']);
    expect(state.markets['9'].tx.close).toBeUndefined();
  });
});
