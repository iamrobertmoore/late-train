import { describe, expect, it } from 'vitest';
import { MarketplaceSource } from '../src/marketplace.ts';
import { SourceError } from '../src/types.ts';
import { fakeFetch, utc } from './helpers.ts';

const KEY = 'test-key-not-real';
const make = (routes: Parameters<typeof fakeFetch>[0], clock = () => utc('2026-12-21T15:45:00'), extra = {}) => {
  const f = fakeFetch(routes, { status: 200, body: '{"trainServices":[]}' });
  return { src: new MarketplaceSource({ url: 'https://rdm.example/api/', key: KEY, fetch: f.fetch, clock, ...extra }), calls: f.calls };
};
// Fixtures recorded 21 Dec 2026 at Birmingham New Street (BHM).
const BHM_PAST = { 'GetDepartureBoardByCRS/BHM/': 'marketplace-BHM-board-1515.json' };

describe('marketplace arrival reads', () => {
  it('asks the destination board from ten minutes before the scheduled arrival, key in a header only', async () => {
    const { src, calls } = make(BHM_PAST);
    await src.arrival('202612218701372', { destCrs: 'BHM', sta: utc('2026-12-21T14:51:00') });
    expect(calls[0].url).toBe('https://rdm.example/api/GetDepartureBoardByCRS/BHM/20261221T144100?numRows=150&timeWindow=120');
    expect(calls[0].headers['x-apikey']).toBe(KEY);
    expect(calls[0].url).not.toContain(KEY);
  });

  it('reads a late arrival: 1M46 Bournemouth to Manchester, 37 min 51 s late at BHM', async () => {
    const { src } = make(BHM_PAST);
    const r = await src.arrival('202612218701372', { destCrs: 'BHM', sta: utc('2026-12-21T14:51:00') });
    expect(r).toMatchObject({ source: 'marketplace', state: 'arrived', delaySeconds: 2271, ataLocal: '2026-12-21T15:28:51', readAt: utc('2026-12-21T15:45:00') });
    expect(r.generatedAt).toMatch(/^2026-12-21T15:/);
  });

  it('reads an arrival under five minutes late: 2H59, 3 min 32 s', async () => {
    const { src } = make(BHM_PAST);
    const r = await src.arrival('202612217144811', { destCrs: 'BHM', sta: utc('2026-12-21T15:08:00') });
    expect(r).toMatchObject({ state: 'arrived', delaySeconds: 212 });
  });

  it('a train not on the board is pending, not void', async () => {
    const { src } = make(BHM_PAST);
    const r = await src.arrival('202612210000000', { destCrs: 'BHM', sta: utc('2026-12-21T15:08:00') });
    expect(r).toMatchObject({ state: 'pending', reason: 'not on the board' });
  });

  it('a cancelled row is checked at the origin: 1V89 was terminated short at BHM and did arrive there', async () => {
    const { src, calls } = make({ ...BHM_PAST, 'GetDepBoardWithDetails/NCL/20261221T122800': 'marketplace-NCL-to-BHM-1228.json' });
    const r = await src.arrival('202612218701615', { destCrs: 'BHM', sta: utc('2026-12-21T15:28:00') });
    expect(r).toMatchObject({ state: 'arrived', delaySeconds: 589 });
    // Searched back an hour at a time until the run was found.
    expect(calls.slice(1).map((c) => c.url.split('/')[6].split('?')[0])).toEqual(['20261221T142800', '20261221T132800', '20261221T122800']);
    expect(calls[3].url).toContain('filterCRS=BHM&filterType=to');
  });

  it('and is void further on, where it was cancelled (Reading)', async () => {
    const board = { status: 200, body: JSON.stringify({ trainServices: [{ rid: '202612218701615', isCancelled: true, std: '2026-12-21T17:20:00', origin: [{ crs: 'NCL', locationName: 'Newcastle' }] }] }) };
    const { src } = make({ 'GetDepartureBoardByCRS/RDG/': board, 'GetDepBoardWithDetails/NCL/20261221T123100': 'marketplace-NCL-to-BHM-1228.json' });
    const r = await src.arrival('202612218701615', { destCrs: 'RDG', sta: utc('2026-12-21T17:15:00'), fromCrs: 'NCL', std: utc('2026-12-21T12:33:00') });
    expect(r).toMatchObject({ state: 'did-not-happen', reason: 'cancelled at the station' });
  });

  it('a cancelled row that the origin does not explain stays pending', async () => {
    const { src } = make(BHM_PAST);
    const r = await src.arrival('202612218701615', { destCrs: 'BHM', sta: utc('2026-12-21T15:28:00') });
    expect(r.state).toBe('pending');
  });

  it('an HTTP error throws without the key in the message', async () => {
    const { src } = make({ 'GetDepartureBoardByCRS/': { status: 500, body: `{"fault":"Unable to route ${KEY}"}` } });
    const err = await src.arrival('x', { destCrs: 'BHM', sta: 0 }).catch((e) => e);
    expect(err).toBeInstanceOf(SourceError);
    expect(err.status).toBe(500);
    expect(String(err.message)).not.toContain(KEY);
  });
});

describe('marketplace upcoming arrivals', () => {
  const now = utc('2026-12-21T15:47:09');
  const UP = { 'GetDepartureBoardByCRS/BHM/': 'marketplace-BHM-board-1547.json' };

  it('lists trains calling at the station 10 to 40 minutes ahead that go on from it', async () => {
    const { src, calls } = make(UP, () => now, { checkDetails: false });
    const cs = await src.upcomingArrivals({ stations: ['BHM'], minMinutes: 10, maxMinutes: 40, now });
    expect(calls[0].url).toContain('GetDepartureBoardByCRS/BHM/20261221T155209?numRows=150&timeWindow=60');
    expect(cs.length).toBeGreaterThan(0);
    for (const c of cs) {
      expect(c.sta).toBeGreaterThanOrEqual(now + 600);
      expect(c.sta).toBeLessThanOrEqual(now + 2400);
      expect(c.fromCrs).not.toBe('BHM');
      expect(c.destCrs).toBe('BHM');
      expect(c.terminates).toBe(false);
    }
    const plymouth = cs.find((c) => c.trainid === '2P43');
    expect(plymouth).toMatchObject({ fromCrs: 'BMV', destName: 'Birmingham New Street', staLocal: '2026-12-21T16:03:00', operatorCode: 'LM' });
    // The recorded board forecasts it on time, to the minute.
    expect(plymouth?.eta).toBe(utc('2026-12-21T16:03:00'));
    // Ordered by arrival.
    expect(cs.map((c) => c.sta)).toEqual(cs.map((c) => c.sta).slice().sort((a, b) => a - b));
  });

  it('marks trains that join or divide after the station, and unchecked ones, as dividing', async () => {
    const divide = { status: 200, body: JSON.stringify({ trainServices: [{ rid: '202612217145760', subsequentLocations: [{ crs: 'LTV', associations: [{ category: 'divide', rid: '1' }] }] }] }) };
    const plain = { status: 200, body: JSON.stringify({ trainServices: [{ rid: '202612218701465', subsequentLocations: [{ crs: 'BMH', associations: [{ category: 'next', rid: '2' }] }] }] }) };
    const { src } = make({ ...UP, 'GetDepBoardWithDetails/BHM/20261221T160500': divide, 'GetDepBoardWithDetails/BHM/20261221T160200': plain }, () => now, { detailsPerStation: 2 });
    const cs = await src.upcomingArrivals({ stations: ['BHM'], minMinutes: 5, maxMinutes: 40, now });
    const by = Object.fromEntries(cs.map((c) => [c.trainid, c.dividing]));
    expect(by['1O22']).toBe(false);
    expect(Object.values(by).filter((d) => !d).length).toBeLessThanOrEqual(2);
  });

  it('skips a station whose board errors', async () => {
    const { src } = make({ 'GetDepartureBoardByCRS/XXX/': { status: 500, body: '{}' }, ...UP }, () => now, { checkDetails: false });
    const cs = await src.upcomingArrivals({ stations: ['XXX', 'BHM'], minMinutes: 10, maxMinutes: 40, now });
    expect(cs.length).toBeGreaterThan(0);
  });
});

describe('recorded run: 1W80 Gatwick Express, London Victoria to Brighton, 21 Dec 2026', () => {
  // Polled by both sources through the afternoon. Both first showed the arrival within
  // two seconds of each other, about seven seconds after it happened.
  const sta = utc('2026-12-21T15:57:00');
  it('reads 42 s late from the origin board, with the same path the recorder used', async () => {
    const { src, calls } = make({ 'GetDepBoardWithDetails/VIC/20261221T145800': 'marketplace-VIC-to-BTN-1458.json' });
    const hint = { destCrs: 'BTN', sta, fromCrs: 'VIC', std: utc('2026-12-21T15:00:00') };
    expect(src.originPaths('202612218840589', 'VIC', hint)).toEqual(['GetDepBoardWithDetails/VIC/20261221T145800?numRows=10&filterCRS=BTN&filterType=to&timeOffset=0&timeWindow=30']);
    const r = await src.arrivalFromOrigin('202612218840589', 'VIC', hint);
    expect(r?.state).toMatchObject({ state: 'arrived', delaySeconds: 42, ataLocal: '2026-12-21T15:57:42' });
    expect(calls).toHaveLength(1);
  });
});
