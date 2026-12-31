import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { Keypair } from '@stellar/stellar-sdk';
import type { Candidate, UpcomingQuery } from 'rail-feed';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { Chain } from '../src/chain.ts';
import { Keeper } from '../src/keeper.ts';
import { atMealtime, pickLater, spans } from '../src/pick.ts';
import { emptyState, eventIdOf, subjectFor, type MarketRecord } from '../src/state.ts';

const NOW = Date.parse('2026-12-27T09:00:00Z') / 1000;
let n = 0;
/** A train due `min` minutes after NOW, on a route of its own unless told otherwise. */
const train = (min: number, over: Partial<Candidate> = {}): Candidate => {
  n++;
  return {
    rid: `2026122700${String(n).padStart(5, '0')}`, trainid: '1A00', operator: 'Northern', operatorCode: 'NT', fromCrs: `F${n}`, fromName: `Town ${n}`, destCrs: 'MAN', destName: 'Manchester Piccadilly',
    staLocal: '', sta: NOW + min * 60, terminusCrs: 'MAN', terminates: false, dividing: false, cancelled: false, ...over,
  };
};
const minutes = (c: { sta: number }) => (c.sta - NOW) / 60;

describe('choosing trains hours ahead', () => {
  const o = { now: NOW, minMinutes: 120, maxMinutes: 480, want: 4 };
  const pickAll = (cands: Candidate[], want: number, held: Candidate[] = []) => {
    const out: Candidate[] = [];
    for (let c = pickLater(cands, held, { ...o, want }); c && held.length + out.length < want; c = pickLater(cands, [...held, ...out], { ...o, want })) out.push(c);
    return out;
  };

  it('takes one from each part of the window, not the first four due', () => {
    const cands = Array.from({ length: 36 }, (_, i) => train(120 + i * 10));
    expect(pickAll(cands, 4).map(minutes)).toEqual([120, 210, 300, 390]);
  });

  it('goes to a station that has none yet before the soonest train', () => {
    const held = [train(130)];
    const here = train(220);
    const elsewhere = train(260, { destCrs: 'YRK' });
    expect(pickLater([here, elsewhere], held, o)).toBe(elsewhere);
  });

  it('fills the part left empty as trains come nearer, counting a train under two hours away in the first part', () => {
    const held = [train(70), train(150), train(240), train(330)];
    expect(minutes(pickLater([train(125), train(215), train(400)], held, { ...o, want: 5 })!)).toBe(400);
  });

  it('takes one per route, no RID twice, and only trains in the window that run as planned', () => {
    const a = train(130, { fromCrs: 'LIV' });
    const cands = [train(119), train(481), train(200, { fromCrs: 'LIV' }), train(200, { cancelled: true }), train(200, { dividing: true }), train(200, { terminates: true }), train(200, { eta: NOW + 203 * 60 })];
    expect(pickLater(cands, [a], o)).toBeNull();
    expect(pickLater([a], [], { ...o, takenRids: new Set([a.rid]) })).toBeNull();
  });

  it('knows lunch and dinner by the clock in London, summer and winter', () => {
    const at = (iso: string) => atMealtime(Date.parse(iso) / 1000);
    expect([at('2026-12-31T11:29:00Z'), at('2026-12-31T11:30:00Z'), at('2026-12-31T14:30:00Z'), at('2026-12-31T14:31:00Z')]).toEqual([false, true, true, false]);
    expect([at('2026-12-31T16:59:00Z'), at('2026-12-31T19:12:00Z'), at('2026-12-31T21:01:00Z'), at('2027-01-01T00:30:00Z')]).toEqual([false, true, false, false]);
    expect([at('2027-07-01T10:30:00Z'), at('2027-07-01T14:00:00Z')]).toEqual([true, false]);
  });

  it('cuts the window so that one board covers each piece', () => {
    expect(spans(120, 480)).toEqual([[120, 210], [210, 300], [300, 390], [390, 480]]);
    expect(spans(120, 320)).toEqual([[120, 187], [187, 253], [253, 320]]);
    expect(spans(500, 480)).toEqual([]);
  });
});

describe('keeping markets open on later trains', () => {
  beforeEach(() => {
    vi.useFakeTimers({ toFake: ['Date'], now: NOW * 1000 });
    vi.stubEnv('ADMIN_SECRET', Keypair.random().secret());
  });
  afterEach(() => {
    vi.useRealTimers();
    vi.unstubAllEnvs();
  });

  const rec = (market: number, c: Candidate, over: Partial<MarketRecord> = {}): MarketRecord => ({
    market, event: `e${market}`, subject: '', rid: c.rid, fromCrs: c.fromCrs, destCrs: c.destCrs, sta: c.sta, closesAt: c.sta - 120, notBefore: c.sta - 900,
    label: `train ${market}`, route: `${c.fromCrs}-${c.destCrs}`, status: 'open', tx: { reports: [] }, ...over,
  });

  /** A keeper on a fake chain and feed. Boards list the `trains` due in the time asked for. */
  const setup = (trains: Candidate[], held: Candidate[] = [], o: { listing?: () => void; board?: (q: UpcomingQuery) => void; stations?: string[] } = {}) => {
    const boards: UpcomingQuery[] = [];
    let next = 100n;
    const chain = {
      dep: {},
      openCostXlm: async () => 1,
      readOracle: async () => ({}),
      writeOracle: async (what: string) => ({ hash: 'o', result: eventIdOf(what.replace('open ', '')) }),
      writeMarket: async () => {
        o.listing?.();
        return { hash: 'l', result: next++ };
      },
    } as unknown as Chain;
    const state = emptyState('C1', 'C2');
    held.forEach((c, i) => (state.markets[String(i)] = rec(i, c)));
    const k = new Keeper(chain, state, join(mkdtempSync(join(tmpdir(), 'keeper-')), 's.json'), { stations: o.stations ?? ['MAN', 'YRK', 'LDS', 'BHM', 'CRE'] });
    const vetted: string[] = [];
    Object.assign(k as unknown as Record<string, unknown>, {
      reader: () => ({ marketCount: async () => 0 }),
      seedRoute: async () => {},
      vet: async (c: Candidate) => {
        vetted.push(c.rid);
        return c.operator === 'Unknown' ? 'relay does not know it' : null;
      },
      marketplaceSource: {
        upcomingArrivals: async (q: UpcomingQuery) => {
          boards.push(q);
          o.board?.(q);
          return trains.filter((c) => minutes(c) >= q.minMinutes && minutes(c) <= q.maxMinutes);
        },
      },
    });
    const due = () => Object.values(state.markets).filter((m) => m.market >= 100).map(minutes).sort((a, b) => a - b);
    return { k, state, boards, vetted, due };
  };

  it('opens them across the window, with one board for each part of it', async () => {
    const { k, boards, due } = setup(Array.from({ length: 144 }, (_, i) => train(120 + i * 10)));
    await k.openLater(4);
    expect(due()).toEqual([120, 480, 840, 1200]);
    expect(boards.map((q) => [q.minMinutes, q.maxMinutes])).toEqual(spans(120, 1560));
    expect(new Set(boards.map((q) => q.stations.join())).size).toBe(5);
  });

  it('keeps trains to one station at lunch and dinner on top of the rest', async () => {
    const ecr = Array.from({ length: 144 }, (_, i) => train(120 + i * 10, { destCrs: 'ECR' }));
    const { k, state, boards } = setup(ecr, [], { stations: ['ECR'] });
    await k.openLater(1);
    const opened = Object.values(state.markets).filter((m) => m.market >= 100);
    expect(opened).toHaveLength(5);
    const hours = opened.slice(0, 4).map((m) => new Date(m.sta * 1000).getUTCHours());
    expect(opened.slice(0, 4).every((m) => atMealtime(m.sta))).toBe(true);
    expect(hours.some((h) => h < 15) && hours.some((h) => h > 16)).toBe(true);
    // Full: another search reads nothing.
    const once = boards.length;
    vi.setSystemTime((NOW + 700) * 1000);
    await k.openLater(1);
    expect(boards).toHaveLength(once);
  });

  it('finding no mealtime train there, it reads only the boards that could have one', async () => {
    const { k, boards } = setup([], [train(300, { destCrs: 'MAN' })], { stations: ['ECR'] });
    await k.openLater(1);
    expect(boards.length).toBeGreaterThan(0);
    expect(boards.length).toBeLessThan(12);
  });

  it('counts the two pools apart, and a train that comes within 40 minutes moves to the near one', async () => {
    const near = [train(15), train(20)];
    const later = [train(41), train(200)];
    const { k, due } = setup([train(30), train(300)], [...near, ...later]);
    await k.open(2);
    await k.openLater(2);
    expect(due()).toEqual([]);
    vi.setSystemTime((NOW + 60) * 1000);
    await k.open(2); // three near now
    await k.openLater(2); // one later
    expect(due()).toEqual([300]);
  });

  it('a later train holds up no near train on its route, and is never listed twice itself', async () => {
    const held = train(130, { fromCrs: 'LIV' });
    const sameRoute = train(25, { fromCrs: 'LIV' });
    const { k, state, due } = setup([sameRoute, held], [held]);
    await k.open(6);
    expect(due()).toEqual([25]);
    await k.openLater(4);
    vi.setSystemTime((NOW + 100 * 60) * 1000);
    await k.open(6);
    expect(Object.values(state.markets).filter((m) => m.rid === held.rid)).toHaveLength(1);
  });

  it('searches at most every ten minutes, and only when there is room', async () => {
    const full = setup([], [train(130)]);
    await full.k.openLater(1);
    expect(full.boards).toEqual([]);
    const { k, boards } = setup([]);
    await k.openLater(1);
    const once = boards.length;
    vi.setSystemTime((NOW + 599) * 1000);
    await k.openLater(1);
    expect(boards).toHaveLength(once);
    vi.setSystemTime((NOW + 600) * 1000);
    await k.openLater(1);
    expect(boards).toHaveLength(2 * once);
  });

  it('says nothing and reads at most three rounds of boards when no train runs', async () => {
    const out = vi.spyOn(process.stdout, 'write').mockReturnValue(true);
    const { k, boards } = setup([]);
    await k.openLater(4);
    const said = out.mock.calls.length;
    out.mockRestore();
    expect(said).toBe(0);
    expect(boards).toHaveLength(3 * 16);
  });

  it('still checks each train, and gives up after a few that fail', async () => {
    const { k, vetted, due } = setup([train(125, { operator: 'Unknown' }), train(140)]);
    await k.openLater(1);
    expect(due()).toEqual([140]);
    expect(vetted).toHaveLength(2);
    const none = setup(Array.from({ length: 30 }, (_, i) => train(120 + i, { operator: 'Unknown' })));
    await none.k.openLater(1);
    expect(none.vetted).toHaveLength(7);
  });

  it('stops a search that takes over a minute', async () => {
    const { k, boards } = setup([], [], { board: () => void vi.setSystemTime(Date.now() + 31_000) });
    await k.openLater(4);
    expect(boards).toHaveLength(2);
  });

  it('a failed later listing is not paid for again, and near trains still open', async () => {
    let works = false;
    const { k, state, due } = setup([train(20), train(200)], [], {
      listing: () => {
        if (!works) throw new Error('over the maximum fee');
      },
    });
    await expect(k.openLater(4)).rejects.toThrow(/stopping this search: over the maximum fee/);
    expect(Object.keys(state.pending)).toHaveLength(1);
    works = true;
    await k.open(1);
    expect(due()).toEqual([20]);
    await k.openLater(4); // finishes the waiting one, though no search is due
    expect(due()).toEqual([20, 200]);
    expect(state.pending).toEqual({});
  });

  it('a waiting near listing does not use the later room, or the other way round', async () => {
    const waiting = train(200);
    const { k, state } = setup([]);
    const subject = subjectFor(waiting.rid, waiting.destCrs);
    state.pending[eventIdOf(subject).toString('hex')] = { subject, openTx: 'o', candidate: waiting };
    await k.open(6);
    expect(Object.keys(state.pending)).toHaveLength(1);
  });

  it('runs last in a tick, and its failure stops nothing', async () => {
    const { k } = setup([], [], { board: () => { throw new Error('board timed out'); } });
    const ran: string[] = [];
    const step = (name: string) => async () => void ran.push(name);
    const later = k.openLater.bind(k);
    Object.assign(k, { closeEarly: step('close'), open: step('open'), report: async (w: string) => void ran.push(`report ${w}`), settle: step('settle'), release: step('release') });
    k.openLater = async (max) => {
      ran.push('later');
      return later(max);
    };
    await k.tick(6, 4);
    await k.tick(6, 4);
    const all = ['close', 'open', 'report a', 'report b', 'settle', 'release', 'later'];
    expect(ran).toEqual([...all, ...all]);
  });
});
