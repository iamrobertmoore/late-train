import { describe, expect, it } from 'vitest';
import { MarketplaceSource } from '../src/marketplace.ts';
import { RelaySource } from '../src/relay.ts';
import { fakeFetch, utc } from './helpers.ts';

const make = (routes: Parameters<typeof fakeFetch>[0], clock = () => utc('2026-12-21T15:45:00')) => {
  const f = fakeFetch(routes);
  return { src: new RelaySource({ fetch: f.fetch, clock }), calls: f.calls };
};

describe('relay arrival reads', () => {
  it('reads by RID from the public relay', async () => {
    const { src, calls } = make({ 'service/202612218701372': 'relay-service-1M46.json' });
    const r = await src.arrival('202612218701372', { destCrs: 'BHM', sta: utc('2026-12-21T14:51:00') });
    expect(calls[0].url).toBe('https://national-rail-api.davwheat.dev/service/202612218701372');
    expect(r).toMatchObject({ source: 'relay', state: 'arrived', delaySeconds: 2271, readAt: utc('2026-12-21T15:45:00') });
  });

  it('agrees with the marketplace on the same train', async () => {
    const a = new MarketplaceSource({ url: 'https://rdm.example', key: 'k', fetch: fakeFetch({ 'GetDepartureBoardByCRS/BHM/': 'marketplace-BHM-board-1515.json' }).fetch });
    const { src } = make({ 'service/202612217106470': { status: 200, body: JSON.stringify({ rid: '202612217106470', locations: [{ crs: 'BHM', sta: '2026-12-21T15:01:00', ata: '2026-12-21T15:26:33', ataSpecified: true }] }) } });
    const hint = { destCrs: 'BHM', sta: utc('2026-12-21T15:01:00') };
    const [ra, rb] = await Promise.all([a.arrival('202612217106470', hint), src.arrival('202612217106470', hint)]);
    expect(ra.state).toBe('arrived');
    expect(rb.state).toBe('arrived');
    if (ra.state === 'arrived' && rb.state === 'arrived') expect(ra.delaySeconds).toBe(rb.delaySeconds);
  });

  it('a train terminated short arrived where it stopped and is void beyond', async () => {
    const { src } = make({ 'service/202612218701615': 'relay-service-1V89.json' });
    expect(await src.arrival('202612218701615', { destCrs: 'BHM', sta: utc('2026-12-21T15:28:00') })).toMatchObject({ state: 'arrived', delaySeconds: 589 });
    expect(await src.arrival('202612218701615', { destCrs: 'RDG', sta: utc('2026-12-21T17:15:00') })).toMatchObject({ state: 'did-not-happen', reason: 'cancelled at the station' });
    expect(await src.arrival('202612218701615', { destCrs: 'KGX', sta: utc('2026-12-21T17:15:00') })).toMatchObject({ state: 'did-not-happen', reason: 'does not call at the station' });
  });

  it('an unknown RID (404 or empty body) is pending', async () => {
    const { src } = make({ 'service/2': { status: 200, body: '' } });
    expect((await src.arrival('1', { destCrs: 'BHM', sta: 0 })).state).toBe('pending');
    expect((await src.arrival('2', { destCrs: 'BHM', sta: 0 })).state).toBe('pending');
  });

  it('a server error throws', async () => {
    const { src } = make({ 'service/': { status: 502, body: 'bad gateway' } });
    await expect(src.arrival('1', { destCrs: 'BHM', sta: 0 })).rejects.toThrow(/HTTP 502/);
  });
});

describe('relay upcoming arrivals', () => {
  it('lists arrivals in the window and says which trains end there', async () => {
    const now = utc('2026-12-21T15:42:14');
    const { src, calls } = make({ 'staffarrivals/BHM/': 'relay-staffarrivals-BHM-1542.json' }, () => now);
    const cs = await src.upcomingArrivals({ stations: ['BHM'], minMinutes: 0, maxMinutes: 10, now });
    expect(calls[0].url).toBe('https://national-rail-api.davwheat.dev/staffarrivals/BHM/50?expand=true&timeOffset=-5&timeWindow=20');
    expect(cs.map((c) => [c.trainid, c.terminates])).toEqual([
      ['1Y39', true],
      ['9G26', true],
      ['1G56', true],
    ]);
    expect(cs[2]).toMatchObject({ fromCrs: 'LIV', fromName: 'Liverpool Lime Street', destCrs: 'BHM', terminusCrs: 'BHM', dividing: false });
  });
});

describe('relay service check', () => {
  it('says whether the train is known and divides', async () => {
    const { src } = make({ 'service/202612218701372': 'relay-service-1M46.json' });
    const s = await src.service('202612218701372');
    expect(s.found).toBe(true);
    expect(s.dividing).toBe(false);
    expect(s.callsAt).toContain('BHM');
    expect((await src.service('1')).found).toBe(false);
  });
});

describe('recorded run: 1W80 London Victoria to Brighton, 21 Dec 2026', () => {
  const hint = { destCrs: 'BTN', sta: utc('2026-12-21T15:57:00') };
  it('is pending twenty minutes out, with the expected time', async () => {
    const { src } = make({ 'service/202612218840589': 'relay-service-1W80-1537.json' });
    expect(await src.arrival('202612218840589', hint)).toMatchObject({ state: 'pending', eta: utc('2026-12-21T15:57:00') });
  });
  it('then arrived 42 s late, as the marketplace read it', async () => {
    const { src } = make({ 'service/202612218840589': 'relay-service-1W80-1557.json' });
    expect(await src.arrival('202612218840589', hint)).toMatchObject({ state: 'arrived', delaySeconds: 42 });
  });
});
