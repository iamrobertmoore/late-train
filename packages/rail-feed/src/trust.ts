// Source C: Network Rail's own train movements (TRUST), "NWR Train Movements" on the Rail
// Data Marketplace. It does not pass through Darwin, which both other sources do: a fault in
// Darwin, its boards or the relay does not touch it. The two do share trackside signalling
// data further up, so this is a second system, not a second pair of eyes on the platform.
//
// TRUST is a stream, not a lookup, so this keeps the few facts needed to answer for a train:
//   0001 activation   links the timetable's train UID (which is inside a Darwin RID) to a TRUST id
//   0002 / 0005       cancelled / reinstated
//   0003 movement     an arrival at a location, with its public and actual times
//   0006 / 0007       starts somewhere else / changes id
// Times are whole minutes. TRUST often sends an arrival up to 80 seconds before the time it
// states, so an arrival counts only once that time has passed.
import { STANOX } from './stanox.ts';
import { SourceError, type ArrivalHint, type ArrivalRead, type ArrivalSource, type ArrivalState } from './types.ts';

export interface TrustMessage {
  header: { msg_type: string };
  body: Record<string, string | undefined>;
}

interface Arrival {
  gbtt: number;
  planned: number;
  actual: number;
}

interface Train {
  /** Arrivals by location, then by planned time, so a correction replaces what it corrects. */
  arrivals: Map<string, Map<number, Arrival>>;
  cancelled?: { type: string };
  newOrigin?: boolean;
  touched: number;
}

const KEEP_SECONDS = 16 * 3600;
/** A quiet feed for this long is a broken feed: it carries over ten messages a second. */
const STALE_SECONDS = 120;
/** A train cancelled part-way may already have called here; give the arrival this long to show. */
const EN_ROUTE_GRACE = 15 * 60;

const secs = (ms: string | undefined) => (ms ? Math.floor(Number(ms) / 1000) : 0);

/** The timetable UID and start date inside a Darwin RID: 202612227145391 is G45391 on 2026-12-22. */
export function uidOf(rid: string): { uid: string; date: string } | null {
  const m = /^(\d{4})(\d{2})(\d{2})(\d{2})(\d{5})$/.exec(rid);
  if (!m) return null;
  const letter = String.fromCharCode(Number(m[4]));
  return /[A-Z]/.test(letter) ? { uid: letter + m[5], date: `${m[1]}-${m[2]}-${m[3]}` } : null;
}

export class TrustSource implements ArrivalSource {
  readonly name = 'trust';
  /** The time of the newest message taken in, Unix seconds. */
  feedTime = 0;
  private readonly trains = new Map<string, Train>();
  private readonly activated = new Map<string, { id: string; at: number }>();
  private readonly watched = new Set(Object.values(STANOX));
  private readonly clock: () => number;
  private readonly ready: () => Promise<unknown>;

  /** `ready` resolves once the feed's recent history has been taken in. */
  constructor(opts: { clock?: () => number; ready?: () => Promise<unknown> } = {}) {
    this.clock = opts.clock ?? (() => Date.now() / 1000);
    this.ready = opts.ready ?? (async () => {});
  }

  private train(id: string, at: number): Train {
    let t = this.trains.get(id);
    if (!t) this.trains.set(id, (t = { arrivals: new Map(), touched: at }));
    t.touched = at;
    return t;
  }

  /** Takes in one batch from the feed, sent at `at` (Unix seconds). Safe to repeat. */
  ingest(batch: TrustMessage[], at: number): void {
    for (const { header, body: b } of batch) {
      const id = b.train_id;
      if (!id) continue;
      switch (header.msg_type) {
        case '0001':
          if (b.train_uid && b.tp_origin_timestamp) this.activated.set(`${b.train_uid.trim()} ${b.tp_origin_timestamp}`, { id, at });
          break;
        case '0002':
          this.train(id, at).cancelled = { type: b.canx_type ?? '' };
          break;
        case '0003': {
          if (b.event_type !== 'ARRIVAL' || !b.loc_stanox || !this.watched.has(b.loc_stanox)) break;
          const at0 = this.train(id, at).arrivals;
          let here = at0.get(b.loc_stanox);
          if (!here) at0.set(b.loc_stanox, (here = new Map()));
          const planned = secs(b.planned_timestamp);
          here.set(planned, { gbtt: secs(b.gbtt_timestamp), planned, actual: secs(b.actual_timestamp) });
          break;
        }
        case '0005':
          delete this.train(id, at).cancelled;
          break;
        case '0006':
          this.train(id, at).newOrigin = true;
          break;
        case '0007': {
          const now = b.revised_train_id;
          if (!now) break;
          for (const a of this.activated.values()) if (a.id === id) a.id = now;
          const old = this.trains.get(id);
          if (old) {
            this.trains.set(now, old);
            this.trains.delete(id);
          }
          break;
        }
      }
    }
    if (at > this.feedTime) this.feedTime = at;
  }

  /** Forgets trains not heard of for 16 hours. */
  prune(): void {
    const cut = this.feedTime - KEEP_SECONDS;
    for (const [k, t] of this.trains) if (t.touched < cut) this.trains.delete(k);
    for (const [k, a] of this.activated) if (a.at < cut) this.activated.delete(k);
  }

  /** The TRUST ids that can be this train: the one its UID was activated under, or else a match by headcode. */
  private idsOf(rid: string, hint: ArrivalHint, stanox: string): string[] {
    const u = uidOf(rid);
    if (!u) return [];
    const a = this.activated.get(`${u.uid} ${u.date}`);
    if (a) return [a.id];
    // Activated before the feed's history starts. Headcode, day, station and public arrival
    // time together name one train; if they ever name two, neither is used.
    if (!hint.trainid) return [];
    const out: string[] = [];
    for (const [id, t] of this.trains) {
      if (id.slice(2, 6) !== hint.trainid || id.slice(8) !== u.date.slice(8)) continue;
      for (const x of t.arrivals.get(stanox)?.values() ?? []) if (x.gbtt === hint.sta && !out.includes(id)) out.push(id);
    }
    return out;
  }

  private stateOf(rid: string, hint: ArrivalHint, now: number): ArrivalState {
    const stanox = STANOX[hint.destCrs];
    if (!stanox) return { state: 'pending', reason: `no location code for ${hint.destCrs}` };
    const ids = this.idsOf(rid, hint, stanox);
    if (ids.length > 1) return { state: 'pending', reason: 'two trains match' };
    const t = ids[0] ? this.trains.get(ids[0]) : undefined;
    if (!t) return { state: 'pending', reason: 'no movements for this train' };
    const hit = [...(t.arrivals.get(stanox)?.values() ?? [])].find((x) => x.gbtt === hint.sta);
    if (hit) {
      if (hit.actual > now) return { state: 'pending', reason: 'arriving', eta: hit.actual };
      return { state: 'arrived', staLocal: iso(hint.sta), ataLocal: iso(hit.actual), ata: hit.actual, delaySeconds: hit.actual - hint.sta };
    }
    if (t.cancelled && !t.newOrigin) {
      if (t.cancelled.type !== 'EN ROUTE' || now > hint.sta + EN_ROUTE_GRACE) return { state: 'did-not-happen', reason: `cancelled ${t.cancelled.type.toLowerCase()}`.trim() };
      return { state: 'pending', reason: 'cancelled en route, may have called here first' };
    }
    return { state: 'pending', reason: 'not arrived yet' };
  }

  async arrival(rid: string, hint: ArrivalHint): Promise<ArrivalRead> {
    await this.ready();
    const now = this.clock();
    if (now - this.feedTime > STALE_SECONDS) throw new SourceError(this.name, 503, `no messages for ${Math.round(now - this.feedTime)} s`);
    // What is known is known as of the newest message, so that is when it was read.
    const readAt = Math.floor(Math.min(now, this.feedTime));
    return { source: this.name, readAt, ...this.stateOf(rid, hint, readAt) };
  }
}

const local = new Intl.DateTimeFormat('sv-SE', { timeZone: 'Europe/London', dateStyle: 'short', timeStyle: 'medium' });
/** UK local time as Darwin writes it. */
const iso = (epoch: number) => local.format(new Date(epoch * 1000)).replace(' ', 'T');

/**
 * Reads `primary`, and `backup` when the primary cannot be read or still has nothing to say
 * `afterSeconds` past the scheduled arrival. The read names the source that answered.
 */
export class BackedUpSource implements ArrivalSource {
  readonly name: string;
  private readonly primary: ArrivalSource;
  private readonly backup: ArrivalSource;
  private readonly afterSeconds: number;
  private readonly clock: () => number;

  constructor(primary: ArrivalSource, backup: ArrivalSource, afterSeconds = 900, clock = () => Date.now() / 1000) {
    this.name = `${primary.name}, then ${backup.name}`;
    this.primary = primary;
    this.backup = backup;
    this.afterSeconds = afterSeconds;
    this.clock = clock;
  }

  async arrival(rid: string, hint: ArrivalHint): Promise<ArrivalRead> {
    let read: ArrivalRead;
    try {
      read = await this.primary.arrival(rid, hint);
    } catch {
      return this.backup.arrival(rid, hint);
    }
    if (read.state === 'pending' && this.clock() > hint.sta + this.afterSeconds) return this.backup.arrival(rid, hint);
    return read;
  }
}
