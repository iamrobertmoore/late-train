import { describe, expect, it } from 'vitest';
import { boardTime, darwinTime, delaySeconds, londonHhmm, londonToEpoch } from '../src/time.ts';
import { utc } from './helpers.ts';

describe('UK local times', () => {
  it('reads a December time as GMT', () => {
    expect(londonToEpoch('2026-12-21T15:57:00')).toBe(utc('2026-12-21T15:57:00'));
  });
  it('reads a July time as BST', () => {
    expect(londonToEpoch('2026-07-01T12:00:00')).toBe(utc('2026-07-01T11:00:00'));
  });
  it('writes board times in local time, in both seasons', () => {
    expect(boardTime(utc('2026-12-21T14:58:00'))).toBe('20261221T145800');
    expect(boardTime(utc('2026-07-01T23:30:05'))).toBe('20260702T003005');
    expect(londonHhmm(utc('2026-07-01T13:04:00'))).toBe('14:04');
  });
  it('treats Darwin placeholders as unset', () => {
    expect(darwinTime('0001-01-01T00:00:00')).toBeNull();
    expect(darwinTime(undefined)).toBeNull();
    expect(darwinTime('')).toBeNull();
    expect(darwinTime('2026-12-21T15:00:13')).toBe('2026-12-21T15:00:13');
  });
});

describe('delay in seconds', () => {
  it('is actual minus scheduled', () => {
    expect(delaySeconds('2026-12-21T14:51:00', '2026-12-21T15:28:51')).toBe(2271);
  });
  it('is negative when early', () => {
    expect(delaySeconds('2026-12-21T15:19:00', '2026-12-21T15:17:21')).toBe(-99);
  });
  it('crosses midnight with the right dates', () => {
    expect(delaySeconds('2026-12-21T23:58:00', '2026-12-22T00:03:00')).toBe(300);
  });
  it('crosses midnight when the actual time kept the scheduled date', () => {
    expect(delaySeconds('2026-12-21T23:58:00', '2026-12-21T00:03:00')).toBe(300);
    expect(delaySeconds('2026-12-22T00:02:00', '2026-12-22T23:59:00')).toBe(-180);
  });
  it('is right across the clocks going back', () => {
    // 25 Oct 2026: 01:59 BST is followed by 01:00 GMT.
    expect(delaySeconds('2026-10-25T00:50:00', '2026-10-25T02:10:00')).toBe(80 * 60 + 3600);
  });
});
