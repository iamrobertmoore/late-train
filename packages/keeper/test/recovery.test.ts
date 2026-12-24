import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { nativeToScVal } from '@stellar/stellar-sdk';
import { describe, expect, it } from 'vitest';
import type { Chain } from '../src/chain.ts';
import { Keeper } from '../src/keeper.ts';
import { emptyState, eventIdOf, subjectFor } from '../src/state.ts';

// A keeper stopped after signing a listing but before recording it must not list the train
// again on its next run (this happened once on testnet, 21 Dec 2026: markets 14 and 15).
describe('recovering a listing signed before a stop', () => {
  const sta = Math.floor(Date.now() / 1000) + 20 * 60;
  const c = { rid: '202612218709630', trainid: '1N52', operator: 'Northern', operatorCode: 'NT', fromCrs: 'MIA', fromName: 'Manchester Airport', destCrs: 'MAN', destName: 'Manchester Piccadilly', staLocal: '', sta, terminusCrs: 'MAN', terminates: false, dividing: false, cancelled: false };
  const subject = subjectFor(c.rid, c.destCrs);
  const hex = eventIdOf(subject).toString('hex');

  const setup = (lookup: () => Promise<unknown>) => {
    const writes: string[] = [];
    const chain = {
      lookup,
      writeMarket: async (what: string) => { writes.push(what); return { hash: 'new', result: 99n }; },
      readMarket: async () => { throw new Error('should not scan'); },
      readOracle: async () => ({}),
    } as unknown as Chain;
    const state = emptyState('C1', 'C2');
    state.pending[hex] = { subject, openTx: 'o', listTx: 'l', listSignedAt: Math.floor(Date.now() / 1000) - 30, candidate: c };
    const k = new Keeper(chain, state, join(mkdtempSync(join(tmpdir(), 'keeper-')), 's.json'), { stations: [] });
    return { k, state, writes };
  };

  it('records the market from the confirmed transaction instead of listing again', async () => {
    const { k, state, writes } = setup(async () => ({ status: 'success', returnValue: nativeToScVal(14n, { type: 'u64' }) }));
    await k.open(0);
    expect(writes).toEqual([]);
    expect(state.markets['14']).toMatchObject({ market: 14, rid: c.rid, tx: { open: 'o', list: 'l' } });
    expect(state.pending).toEqual({});
  });

  it('waits while the signed listing may still land', async () => {
    const { k, state, writes } = setup(async () => ({ status: 'not-found' }));
    await k.open(0);
    expect(writes).toEqual([]);
    expect(state.pending[hex]).toBeDefined();
  });
});
