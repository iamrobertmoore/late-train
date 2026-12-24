import { describe, expect, it } from 'vitest';
import type { Candidate } from 'rail-feed';
import { VOID } from '../src/config.ts';
import { describeRead, fmtUsdc, labelOf, parseUsdc, pickTrains, repeatsRefused, routeOf, shouldReport, valueOf } from '../src/pick.ts';

const NOW = Date.parse('2026-12-21T18:00:00Z') / 1000;
let n = 0;
const cand = (over: Partial<Candidate>): Candidate => ({
  rid: `2026122100000${n++}`,
  trainid: '1A00',
  operator: 'CrossCountry',
  operatorCode: 'XC',
  fromCrs: 'NCL',
  fromName: 'Newcastle',
  destCrs: 'BHM',
  destName: 'Birmingham New Street',
  staLocal: '2026-12-21T18:20:00',
  sta: NOW + 20 * 60,
  std: NOW + 24 * 60,
  terminusCrs: 'RDG',
  terminates: false,
  dividing: false,
  cancelled: false,
  ...over,
});

describe('picking trains', () => {
  it('keeps the 10 to 40 minute window and drops dividing, cancelled and terminating trains', () => {
    const keep = cand({});
    const picks = pickTrains(
      [cand({ sta: NOW + 5 * 60 }), cand({ sta: NOW + 45 * 60 }), cand({ dividing: true, fromCrs: 'A' }), cand({ cancelled: true, fromCrs: 'B' }), cand({ terminates: true, fromCrs: 'C' }), keep],
      { max: 6, now: NOW },
    );
    expect(picks).toEqual([keep]);
  });

  it('takes one train per route and none on a route or RID already open', () => {
    const a = cand({ sta: NOW + 15 * 60 });
    const b = cand({ sta: NOW + 25 * 60 }); // same route NCL-BHM
    const c = cand({ fromCrs: 'BRI', sta: NOW + 30 * 60 });
    const d = cand({ fromCrs: 'PLY', sta: NOW + 31 * 60 });
    expect(pickTrains([b, a, c], { max: 6, now: NOW }).map(routeOf)).toEqual(['NCL-BHM', 'BRI-BHM']);
    expect(pickTrains([a, c, d], { max: 6, now: NOW, takenRoutes: new Set(['NCL-BHM']), takenRids: new Set([d.rid]) })).toEqual([c]);
  });

  it('lists no train already forecast three minutes late or more', () => {
    const sta = NOW + 20 * 60;
    const early = cand({ fromCrs: 'A', eta: sta - 60 });
    const slight = cand({ fromCrs: 'B', eta: sta + 179 });
    const late = cand({ fromCrs: 'C', eta: sta + 180 });
    const unknown = cand({ fromCrs: 'D' });
    expect(pickTrains([early, slight, late, unknown], { max: 9, now: NOW }).map((c) => c.fromCrs).sort()).toEqual(['A', 'B', 'D']);
  });

  it('spreads across stations before taking a second train at one', () => {
    const bhm1 = cand({ fromCrs: 'X1', sta: NOW + 11 * 60 });
    const bhm2 = cand({ fromCrs: 'X2', sta: NOW + 12 * 60 });
    const man1 = cand({ fromCrs: 'Y1', destCrs: 'MAN', sta: NOW + 30 * 60 });
    expect(pickTrains([bhm1, bhm2, man1], { max: 2, now: NOW })).toEqual([bhm1, man1]);
  });

  it('labels by arrival time, station and origin', () => {
    expect(labelOf({ sta: Date.parse('2026-12-21T14:04:00Z') / 1000, destName: 'Manchester Piccadilly', fromName: 'Liverpool  Lime Street' })).toBe(
      '14:04 Manchester Piccadilly from Liverpool Lime Street',
    );
  });
});

describe('what a reporter sends', () => {
  const base = { source: 'relay', readAt: NOW };
  it('the delay in seconds when arrived', () => {
    expect(valueOf({ ...base, state: 'arrived', staLocal: '', ataLocal: '2026-12-21T18:05:00', ata: 0, delaySeconds: 312 })).toBe(312n);
    expect(valueOf({ ...base, state: 'arrived', staLocal: '', ataLocal: '2026-12-21T18:05:00', ata: 0, delaySeconds: -40 })).toBe(-40n);
  });
  it('VOID (i128::MIN) when it did not happen', () => {
    expect(valueOf({ ...base, state: 'did-not-happen', reason: 'x' })).toBe(-170141183460469231731687303715884105728n);
    expect(VOID).toBe(-170141183460469231731687303715884105728n);
  });
  it('nothing while pending', () => {
    expect(valueOf({ ...base, state: 'pending', reason: 'not arrived yet' })).toBeNull();
    expect(describeRead({ ...base, state: 'pending', reason: 'not arrived yet' })).toBe('pending: not arrived yet');
  });
  it('holds a matching read until it nears the freshness limit, and replaces a different one at once', () => {
    expect(shouldReport(300n, undefined, NOW, 180)).toBe(true);
    expect(shouldReport(300n, { value: 300n, observedAt: NOW - 60 }, NOW, 180)).toBe(false);
    expect(shouldReport(300n, { value: 300n, observedAt: NOW - 110 }, NOW, 180)).toBe(true);
    expect(shouldReport(360n, { value: 300n, observedAt: NOW - 10 }, NOW, 180)).toBe(true);
  });
});

describe('USDC amounts', () => {
  it('parse and print with 7 decimals', () => {
    expect(parseUsdc('0.2')).toBe(2_000_000n);
    expect(parseUsdc('1')).toBe(10_000_000n);
    expect(fmtUsdc(19_047_619n)).toBe('1.9047619');
    expect(fmtUsdc(2_000_000n)).toBe('0.2');
    expect(() => parseUsdc('0.12345678')).toThrow();
  });
});

describe('a pair of reads the oracle refused', () => {
  const sent = (by: string, value: string, result: string) => ({ by, value, result });
  const refused = [sent('a', '68', 'Waiting'), sent('b', '0', 'RefusedDisagree')];
  it('is not sent again while both feeds say the same', () => {
    expect(repeatsRefused(refused, 'a', 68n)).toBe(true);
    expect(repeatsRefused(refused, 'b', 0n)).toBe(true);
  });
  it('is sent when this feed changes its answer', () => {
    expect(repeatsRefused(refused, 'b', 60n)).toBe(false);
  });
  it('is sent again once the other reporter has a new read waiting', () => {
    expect(repeatsRefused([...refused, sent('b', '60', 'Waiting')], 'a', 68n)).toBe(false);
  });
  it('never holds back a first read', () => {
    expect(repeatsRefused([], 'a', 68n)).toBe(false);
    expect(repeatsRefused([sent('a', '68', 'Waiting')], 'b', 68n)).toBe(false);
  });
});
