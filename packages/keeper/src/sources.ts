// Which feed stood behind each reporter's read in a settled market. Reads nothing from chain.
import type { MarketRecord, Reporter, State } from './state.ts';

export type Feed = 'darwin' | 'darwin-relay' | 'trust';

/** Names a read's source as the feed it comes from: both the marketplace and the relay carry Darwin. */
const FEEDS: Record<string, Feed> = { marketplace: 'darwin', relay: 'darwin-relay', trust: 'trust' };

export interface SentRead {
  by: Reporter;
  source: string;
  result: string;
}

/**
 * The feed behind each reporter's read when the oracle decided: the read that decided, and the last one the other
 * reporter had waiting. A pair refused for disagreeing is dropped by the oracle, so nothing before it counts.
 * Null when either is not known.
 */
export function feedsBehind(reads: SentRead[]): Record<Reporter, Feed> | null {
  const held: Partial<Record<Reporter, string>> = {};
  for (const r of reads) {
    if (r.result === 'RefusedDisagree') {
      delete held.a;
      delete held.b;
    }
    if (r.result !== 'Waiting' && r.result !== 'Decided') continue;
    held[r.by] = r.source;
    if (r.result !== 'Decided') continue;
    const a = FEEDS[held.a ?? ''];
    const b = FEEDS[held.b ?? ''];
    return a && b ? { a, b } : null;
  }
  return null;
}

const OPENED = / open: market (\d+) ".*" \S+ .* rid (\d+) open /;
const SENT = / report ([ab]): market (\d+) \S+ (marketplace|relay|trust) .* -> \S+ (\w+) tx [0-9a-f]{64}$/;

/**
 * Reads sent, from the keeper's log, by market id and train (`<id> <rid>`). Two market contracts have used the same
 * ids, and a report line names only the id, so each is tied to the train that id was last opened on in this log.
 */
export function readsInLog(text: string): Map<string, SentRead[]> {
  const ridOf = new Map<string, string>();
  const out = new Map<string, SentRead[]>();
  for (const line of text.split('\n')) {
    const o = OPENED.exec(line);
    if (o) ridOf.set(o[1], o[2]);
    const s = SENT.exec(line);
    if (!s || !ridOf.has(s[2])) continue;
    const key = `${s[2]} ${ridOf.get(s[2])}`;
    if (!out.has(key)) out.set(key, []);
    out.get(key)!.push({ by: s[1] as Reporter, source: s[3], result: s[4] });
  }
  return out;
}

/** Settled on an outcome from the oracle. A market refunded because none ever came has no read that counted. */
const settledOnOutcome = (m: MarketRecord) => m.status === 'settled-late' || m.status === 'settled-on-time' || (m.status === 'void' && m.outcome !== undefined);

export interface Sources {
  rows: { market: number; a: Feed; b: Feed }[];
  /** Settled markets whose sources neither the state file nor the log gives. */
  unknown: number[];
  /** Markets refunded with no outcome. */
  undecided: number;
}

/** The feeds behind every settled market in a state file, with the log for any the file does not cover. */
export function sourcesOf(state: State, log = ''): Sources {
  const logged = readsInLog(log);
  const out: Sources = { rows: [], unknown: [], undecided: 0 };
  for (const m of Object.values(state.markets).sort((x, y) => x.market - y.market)) {
    if (m.status === 'void' && m.outcome === undefined) out.undecided++;
    if (!settledOnOutcome(m)) continue;
    const feeds =
      feedsBehind(m.tx.reports.map((r) => ({ by: r.by, source: r.read.split(':')[0], result: r.result }))) ?? feedsBehind(logged.get(`${m.market} ${m.rid}`) ?? []);
    if (feeds) out.rows.push({ market: m.market, ...feeds });
    else out.unknown.push(m.market);
  }
  return out;
}

export const sourcesCsv = (contract: string, s: Sources) => ['contract,market,reporter_a,reporter_b', ...s.rows.map((r) => `${contract},${r.market},${r.a},${r.b}`), ''].join('\n');

/** One line: how many settled markets each of reporter B's feeds stood behind. */
export function describeSources(s: Sources): string {
  const n = (f: Feed) => s.rows.filter((r) => r.b === f).length;
  return `sources: ${s.rows.length} settled markets; reporter b read trust in ${n('trust')} and darwin-relay in ${n('darwin-relay')}; ${s.unknown.length} left out as unknown${s.unknown.length ? ` (${s.unknown.join(', ')})` : ''}; ${s.undecided} more refunded with no outcome`;
}
