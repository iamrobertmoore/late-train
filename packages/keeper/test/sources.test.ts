import { describe, expect, it } from 'vitest';
import { feedsBehind, readsInLog, sourcesCsv, sourcesOf } from '../src/sources.ts';
import { emptyState, type MarketRecord } from '../src/state.ts';

const read = (by: 'a' | 'b', source: string, result: string) => ({ by, source, result });
const TX = 'ab'.repeat(32);

describe('the feed behind the reads that decided', () => {
  it('is the deciding read and the last one the other reporter had waiting', () => {
    expect(feedsBehind([read('b', 'trust', 'Waiting'), read('b', 'relay', 'Waiting'), read('a', 'marketplace', 'Decided')])).toEqual({ a: 'darwin', b: 'darwin-relay' });
    expect(feedsBehind([read('a', 'marketplace', 'Waiting'), read('b', 'trust', 'Decided')])).toEqual({ a: 'darwin', b: 'trust' });
  });
  it('counts nothing from before a refused pair, nor a read the oracle refused', () => {
    expect(feedsBehind([read('b', 'relay', 'Waiting'), read('a', 'marketplace', 'RefusedDisagree'), read('a', 'marketplace', 'Decided')])).toBeNull();
    expect(feedsBehind([read('b', 'trust', 'Waiting'), read('b', 'relay', 'RefusedStale'), read('a', 'marketplace', 'Decided')])?.b).toBe('trust');
  });
  it('is unknown with no decision or a source it does not know', () => {
    expect(feedsBehind([read('a', 'marketplace', 'Waiting')])).toBeNull();
    expect(feedsBehind([read('a', 'marketplace', 'Waiting'), read('b', 'other', 'Decided')])).toBeNull();
  });
});

describe('sources of settled markets', () => {
  const opened = (id: number, rid: string) => `2026-12-22T11:00:00Z open: market ${id} "11:10 York from Leeds" 1V71 LNR & WMR rid ${rid} open ${TX} list ${TX}`;
  const log = [
    opened(1, '111'),
    `2026-12-22T11:11:00Z report a: market 1 1V71 marketplace arrived 11:14:00 (+4m00s) -> 240s Waiting tx ${TX}`,
    '2026-12-22T11:11:05Z report b: market 1 1V71 at YRK: pending: not arrived yet',
    `2026-12-22T11:11:10Z report b: market 1 1V71 trust arrived 11:14:00 (+4m00s) -> 240s Decided tx ${TX}`,
    `2026-12-22T11:12:00Z report b: market 2 1V72 trust did not happen: cancelled at origin -> VOID Decided tx ${TX}`,
  ].join('\n');
  const rec = (market: number, rid: string, over: Partial<MarketRecord> = {}) => ({ market, rid, status: 'settled-on-time', outcome: '240', tx: { reports: [] }, ...over }) as unknown as MarketRecord;
  const state = (...ms: MarketRecord[]) => ({ ...emptyState('CO', 'CM'), markets: Object.fromEntries(ms.map((m) => [String(m.market), m])) });

  it('ties a log line to the train its id was opened on', () => {
    expect([...readsInLog(log)]).toEqual([['1 111', [read('a', 'marketplace', 'Waiting'), read('b', 'trust', 'Decided')]]]);
  });

  it('uses the state file first, then the log, and never the log of another contract with the same id', () => {
    const reports = [{ by: 'a', result: 'Waiting', read: 'marketplace: arrived 11:14:00' }, { by: 'b', result: 'Decided', read: 'relay: arrived 11:14:00' }] as never;
    expect(sourcesOf(state(rec(1, '111')), log).rows).toEqual([{ market: 1, a: 'darwin', b: 'trust' }]);
    expect(sourcesOf(state(rec(1, '111', { tx: { reports } })), log).rows).toEqual([{ market: 1, a: 'darwin', b: 'darwin-relay' }]);
    expect(sourcesOf(state(rec(1, '999')), log)).toEqual({ rows: [], unknown: [1], undecided: 0 });
  });

  it('leaves out open markets and those refunded with no outcome, and names the unknown', () => {
    const s = sourcesOf(state(rec(1, '111'), rec(2, '222'), rec(3, '333', { status: 'void', outcome: undefined }), rec(4, '444', { status: 'open' })), log);
    expect(s).toMatchObject({ unknown: [2], undecided: 1 });
    expect(sourcesCsv('CM', s)).toBe('contract,market,reporter_a,reporter_b\nCM,1,darwin,trust\n');
  });
});
