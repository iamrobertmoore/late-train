import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { maxOpenXlm, rebuildFromChain, readsOf, type ChainReader } from '../src/keeper.ts';
import { emptyState, eventIdOf, loadState, parseSubject, saveState, subjectFor } from '../src/state.ts';

describe('subjects and event ids', () => {
  it('round-trips a train subject', () => {
    const s = subjectFor('202612218701615', 'BHM');
    expect(s).toBe('gb-rail:arr:202612218701615:BHM');
    expect(parseSubject(s)).toEqual({ rid: '202612218701615', destCrs: 'BHM' });
    expect(parseSubject('check market')).toBeNull();
  });
  it('the event id is SHA-256 of the subject, as the contract computes it', () => {
    expect(eventIdOf('abc').toString('hex')).toBe('ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad');
  });
});

describe('state file', () => {
  it('saves and loads, and refuses one written for other contracts', () => {
    const p = join(mkdtempSync(join(tmpdir(), 'keeper-')), 'state.json');
    const s = emptyState('C1', 'C2');
    saveState(p, s);
    expect(loadState(p, 'C1', 'C2')).toEqual(s);
    expect(() => loadState(p, 'C1', 'C3')).toThrow(/other contracts/);
    expect(loadState(`${p}.missing`, 'C1', 'C2')).toBeNull();
  });
});

describe('rebuilding from chain', () => {
  const subject = 'gb-rail:arr:202612218701615:BHM';
  const ev = eventIdOf(subject);
  const reader: ChainReader = {
    marketCount: async () => 2,
    market: async (i) =>
      i === 0
        ? { event: eventIdOf('a check market'), route: 'CHK-CHK', label: 'check', closes_at: 1n, status: { tag: 'SettledLate' }, outcome: 372n }
        : { event: ev, route: 'NCL-BHM', label: '15:28 Birmingham New Street from Newcastle', closes_at: 1766330760n, status: { tag: 'Open' } },
    event: async (id) =>
      id.equals(ev) ? { subject, not_before: 1766330880n - 900n, status: { tag: 'Final' } } : { subject: 'a check market', not_before: 0n, status: { tag: 'Final' } },
  };

  it('keeps train markets only and recovers rid, stations and times', async () => {
    const out = await rebuildFromChain(reader);
    expect(Object.keys(out)).toEqual(['1']);
    expect(out['1']).toMatchObject({ market: 1, rid: '202612218701615', fromCrs: 'NCL', destCrs: 'BHM', sta: 1766330880, closesAt: 1766330760, status: 'decided', event: ev.toString('hex') });
  });

  it('reads only the newest window, and keeps older records it already had', async () => {
    const asked: number[] = [];
    const counting: ChainReader = { ...reader, market: (i) => (asked.push(i), reader.market(i)) };
    const known = { '0': { market: 0, status: 'settled-late', tx: { reports: [] } } } as never;
    const out = await rebuildFromChain(counting, known, 1);
    expect(asked).toEqual([(await reader.marketCount()) - 1]);
    expect(out['0'].status).toBe('settled-late');
  });

  it('still reads an older market the local file has as unsettled', async () => {
    const asked: number[] = [];
    const counting: ChainReader = { ...reader, market: (i) => (asked.push(i), reader.market(i)) };
    const known = { '0': { market: 0, status: 'open', tx: { reports: [] } } } as never;
    await rebuildFromChain(counting, known, 1);
    expect(asked).toContain(0);
  });

  it('keeps transaction hashes already known', async () => {
    const known = { '1': { tx: { list: 'abc', reports: [] } } } as never;
    const out = await rebuildFromChain(reader, known);
    expect(out['1'].tx.list).toBe('abc');
  });
});

describe('oracle reads map', () => {
  it('reads Map, array and object shapes', () => {
    const r = { value: 1n, observed_at: 2n };
    expect(readsOf(new Map([['G1', r]]))).toEqual([['G1', r]]);
    expect(readsOf([['G1', r]])).toEqual([['G1', r]]);
    expect(readsOf({ G1: r })).toEqual([['G1', r]]);
    expect(readsOf(undefined)).toEqual([]);
  });
});

describe('the price limit on opening trains', () => {
  it('takes a positive number from the environment, and the default otherwise', () => {
    expect(maxOpenXlm('12.5')).toBe(12.5);
    for (const bad of [undefined, '', 'abc', '0', '-3']) expect(maxOpenXlm(bad)).toBe(60);
  });
});
