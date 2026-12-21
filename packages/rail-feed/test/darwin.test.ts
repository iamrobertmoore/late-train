import { describe, expect, it } from 'vitest';
import { callAt, isDividing, isJoinOrDivide, stopState } from '../src/darwin.ts';

describe('associations', () => {
  it('knows join and divide in both encodings', () => {
    expect(isJoinOrDivide('divide')).toBe(true);
    expect(isJoinOrDivide('join')).toBe(true);
    expect(isJoinOrDivide('next')).toBe(false);
    expect(isJoinOrDivide(1)).toBe(true);
    expect(isJoinOrDivide(0)).toBe(true);
    expect(isJoinOrDivide(4)).toBe(false);
  });
  it('finds a divide at any stop', () => {
    expect(isDividing({ rid: 'r', subsequentLocations: [{ crs: 'A' }, { crs: 'B', associations: [{ category: 'divide', rid: 'x' }] }] })).toBe(true);
    expect(isDividing({ rid: 'r', locations: [{ crs: 'A', associations: [{ category: 4 }] }] })).toBe(false);
  });
});

describe('the state of a call', () => {
  it('an actual arrival wins over a cancelled flag (terminated short here)', () => {
    const s = stopState({ crs: 'BHM', sta: '2026-12-21T15:28:00', ata: '2026-12-21T15:37:49', isCancelled: true }, true);
    expect(s).toMatchObject({ state: 'arrived', delaySeconds: 589 });
  });
  it('a cancelled call did not happen', () => {
    expect(stopState({ crs: 'RDG', sta: '2026-12-21T17:15:00', isCancelled: true }, false).state).toBe('did-not-happen');
  });
  it('no call at the station did not happen', () => {
    expect(stopState(null, false)).toMatchObject({ state: 'did-not-happen', reason: 'does not call at the station' });
  });
  it('otherwise pending, with the expected time', () => {
    expect(stopState({ crs: 'BTN', sta: '2026-12-21T15:57:00', eta: '2026-12-21T15:59:00', ata: '0001-01-01T00:00:00', ataSpecified: false }, false)).toMatchObject({
      state: 'pending',
      eta: Date.parse('2026-12-21T15:59:00Z') / 1000,
    });
  });
  it('picks the call nearest the scheduled time when a train calls twice', () => {
    const stops = [
      { crs: 'X', sta: '2026-12-21T10:00:00' },
      { crs: 'X', isPass: true, sta: '2026-12-21T11:00:00' },
      { crs: 'X', sta: '2026-12-21T12:00:00' },
    ];
    expect(callAt(stops, 'X', Date.parse('2026-12-21T11:55:00Z') / 1000)?.sta).toBe('2026-12-21T12:00:00');
  });
});
