// Source B: the public Huxley 2 relay of National Rail's staff feed. No key. It is run by
// someone else on other servers, so a fault or a stale cache there does not touch source A.
//
// A train is read by its RID (`/service/{rid}`), which lists every stop with scheduled,
// expected and actual times. Upcoming trains come from the staff arrivals board, with
// `expand=true` for the calling points.
import { callAt, isDividing, stopState, stopsOf, type DarwinBoard, type DarwinService } from './darwin.ts';
import { darwinTime, londonToEpoch } from './time.ts';
import { SourceError, type ArrivalHint, type ArrivalRead, type Candidate, type FetchLike, type RailSource, type UpcomingQuery } from './types.ts';

export const RELAY_URL = 'https://national-rail-api.davwheat.dev';

export interface RelayOptions {
  url?: string;
  fetch?: FetchLike;
  timeoutMs?: number;
  clock?: () => number;
}

export class RelaySource implements RailSource {
  readonly name = 'relay';
  private readonly opts: Required<RelayOptions>;

  constructor(opts: RelayOptions = {}) {
    this.opts = {
      url: RELAY_URL,
      fetch: globalThis.fetch as unknown as FetchLike,
      timeoutMs: 30_000,
      clock: () => Date.now() / 1000,
      ...opts,
    };
    this.opts.url = this.opts.url.replace(/\/+$/, '');
  }

  private async get<T>(path: string): Promise<{ body: T | null; status: number; readAt: number }> {
    const res = await this.opts.fetch(`${this.opts.url}/${path}`, {
      headers: { accept: 'application/json' },
      signal: AbortSignal.timeout(this.opts.timeoutMs),
    });
    const readAt = Math.floor(this.opts.clock());
    const text = await res.text();
    if (res.status === 404 || (res.status === 200 && !text.trim())) return { body: null, status: res.status, readAt };
    if (res.status !== 200) throw new SourceError(this.name, res.status, `HTTP ${res.status} for ${path.split('?')[0]}`);
    return { body: JSON.parse(text) as T, status: res.status, readAt };
  }

  async arrival(rid: string, hint: ArrivalHint): Promise<ArrivalRead> {
    const { body, readAt } = await this.get<DarwinService & { generatedAt?: string }>(`service/${encodeURIComponent(rid)}`);
    const base = { source: this.name, readAt, generatedAt: body?.generatedAt };
    const stops = body ? stopsOf(body) : [];
    if (!body || !stops.length) return { ...base, state: 'pending', reason: 'service not found' };
    if (body.rid && body.rid !== rid) return { ...base, state: 'pending', reason: `relay answered for ${body.rid}` };
    return { ...base, ...stopState(callAt(stops, hint.destCrs, hint.sta), false) };
  }

  /** Whether the relay knows the train, and whether it joins or divides anywhere on its run. */
  async service(rid: string): Promise<{ found: boolean; dividing: boolean; callsAt: string[] }> {
    const { body } = await this.get<DarwinService>(`service/${encodeURIComponent(rid)}`);
    const stops = body ? stopsOf(body) : [];
    if (!body || !stops.length) return { found: false, dividing: false, callsAt: [] };
    return { found: true, dividing: isDividing(body), callsAt: stops.filter((s) => s.crs && !s.isPass).map((s) => s.crs!) };
  }

  async upcomingArrivals(q: UpcomingQuery): Promise<Candidate[]> {
    const now = q.now ?? this.opts.clock();
    const lo = now + q.minMinutes * 60;
    const hi = now + q.maxMinutes * 60;
    // The relay applies timeOffset/timeWindow against its own clock (minutes, at most 120).
    const offset = Math.max(-120, Math.min(120, q.minMinutes - 5));
    const window = Math.min(120, q.maxMinutes - q.minMinutes + 10);
    const out: Candidate[] = [];
    for (const crs of q.stations) {
      let body: DarwinBoard | null;
      try {
        ({ body } = await this.get<DarwinBoard>(`staffarrivals/${crs}/50?expand=true&timeOffset=${offset}&timeWindow=${window}`));
      } catch (e) {
        if (e instanceof SourceError) continue;
        throw e;
      }
      for (const svc of body?.trainServices ?? []) {
        const c = candidateFrom(svc, body!, crs);
        if (c && c.sta >= lo && c.sta <= hi) out.push(c);
      }
    }
    return out.sort((a, b) => a.sta - b.sta);
  }
}

function candidateFrom(svc: DarwinService, board: DarwinBoard, crs: string): Candidate | null {
  if (svc.isPassengerService === false) return null;
  const sta = darwinTime(svc.sta);
  const eta = darwinTime(svc.eta);
  const origin = svc.origin?.[0];
  if (!sta || !origin?.crs || origin.crs === crs) return null;
  const stdHere = darwinTime(svc.std);
  return {
    rid: svc.rid,
    trainid: svc.trainid ?? '',
    operator: svc.operator ?? '',
    operatorCode: svc.operatorCode ?? '',
    fromCrs: origin.crs,
    fromName: origin.locationName,
    destCrs: crs,
    destName: board.locationName ?? crs,
    staLocal: sta,
    sta: londonToEpoch(sta),
    eta: eta ? londonToEpoch(eta) : undefined,
    std: stdHere ? londonToEpoch(stdHere) : undefined,
    terminusCrs: svc.destination?.[0]?.crs ?? '',
    terminates: !stdHere,
    dividing: isDividing(svc),
    cancelled: !!svc.isCancelled,
  };
}
