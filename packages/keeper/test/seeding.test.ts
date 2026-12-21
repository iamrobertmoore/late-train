import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { Keypair } from '@stellar/stellar-sdk';
import { beforeAll, describe, expect, it } from 'vitest';
import type { Chain } from '../src/chain.ts';
import { Keeper } from '../src/keeper.ts';
import { emptyState, eventIdOf, subjectFor } from '../src/state.ts';

// Before a route's first listing, `open` seeds it from the operator's published punctuality.
describe('seeding a new route before listing', () => {
  beforeAll(() => {
    process.env.ADMIN_SECRET ??= Keypair.random().secret();
  });
  const sta = Math.floor(Date.now() / 1000) + 20 * 60;
  const c = { rid: '202612218700001', trainid: '1M33', operator: 'CrossCountry', operatorCode: 'XC', fromCrs: 'NCL', fromName: 'Newcastle', destCrs: 'BHM', destName: 'Birmingham New Street', staLocal: '', sta, terminusCrs: 'PLY', terminates: false, dividing: false, cancelled: false };

  const setup = (record: { late: number; total: number }, failSeed = false) => {
    const calls: { what: string; args?: unknown }[] = [];
    const client = new Proxy({}, { get: (_t, name) => (args: unknown) => ({ name, args }) });
    const chain = {
      dep: { market: 'CM', eventOracle: 'CO' },
      readMarket: async (what: string) => {
        if (what.startsWith('route')) return record;
        if (what === 'params') return { margin_bps: 500n };
        throw new Error(`unexpected read ${what}`);
      },
      writeOracle: async (what: string) => {
        calls.push({ what });
        return { hash: 'open-tx', result: eventIdOf(subjectFor(c.rid, c.destCrs)) };
      },
      writeMarket: async (what: string, _kp: unknown, build: (m: unknown) => { args: unknown }) => {
        calls.push({ what, args: build(client).args });
        if (failSeed && what.startsWith('seed_route')) throw new Error('simulation failed: BadParams');
        return { hash: `${what.split(' ')[0]}-tx`, result: 7n };
      },
    } as unknown as Chain;
    const k = new Keeper(chain, emptyState('CO', 'CM'), join(mkdtempSync(join(tmpdir(), 'keeper-')), 's.json'), { stations: [] });
    return { k, calls };
  };

  it('seeds a route with no record, then lists', async () => {
    const { k, calls } = setup({ late: 0, total: 0 });
    const rec = await k.openMarket(c);
    expect(rec?.market).toBe(7);
    expect(calls.map((x) => x.what)).toEqual(['open gb-rail:arr:202612218700001:BHM', 'seed_route NCL-BHM', 'list NCL-BHM']);
    expect(calls[1].args).toEqual({ route: 'NCL-BHM', late: 6, total: 20 });
  });

  it('does not seed a route that has a record', async () => {
    const { k, calls } = setup({ late: 1, total: 3 });
    await k.openMarket(c);
    expect(calls.map((x) => x.what)).toEqual(['open gb-rail:arr:202612218700001:BHM', 'list NCL-BHM']);
  });

  it('still lists when seeding fails', async () => {
    const { k, calls } = setup({ late: 0, total: 0 }, true);
    const rec = await k.openMarket(c);
    expect(rec?.market).toBe(7);
    expect(calls.map((x) => x.what)).toEqual(['open gb-rail:arr:202612218700001:BHM', 'seed_route NCL-BHM', 'list NCL-BHM']);
  });

  it('plans the seed and the prices it would list at', async () => {
    const { k } = setup({ late: 0, total: 0 });
    const p = await k.planListing(c);
    expect(p).toMatchObject({ route: 'NCL-BHM', seed: { seed: true, late: 6, total: 20 }, prior: { operator: 'CrossCountry', by: 'code' }, priceLateBps: 3340, priceOnTimeBps: 7159 });
  });
});
