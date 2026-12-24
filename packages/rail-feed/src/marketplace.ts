// Source A: Rail Data Marketplace, "Live Departure Board - Staff Version".
//
// This subscription has departure boards only (arrival boards answer 500), and a board
// "with details" stops at 10 services whatever `numRows` asks for. So this source reads a
// station's own departure board: every train that calls there and goes on is listed with
// its scheduled, expected and actual arrival at that station. Asked about a past time the
// staff board still lists the run with actual times. The staff board ignores `timeOffset`,
// so the offset goes into the time in the path.
//
// Trains that end at the station are not on its departure board. The keeper opens markets
// only on trains that continue, so both sources can read every market.
import { callAt, isDividing, stopState, type DarwinBoard, type DarwinService } from './darwin.ts';
import { boardTime, darwinTime, londonToEpoch } from './time.ts';
import { SourceError, type ArrivalHint, type ArrivalRead, type ArrivalState, type Candidate, type FetchLike, type RailSource, type UpcomingQuery } from './types.ts';

export interface MarketplaceOptions {
  /** Base URL of the staff board API (env `RDM_BOARD_URL`). */
  url: string;
  /** API key (env `RDM_BOARD_KEY`). Sent as the `x-apikey` header and never logged. */
  key: string;
  fetch?: FetchLike;
  /** Look up each candidate's later stops to rule out trains that join or divide. Default true. */
  checkDetails?: boolean;
  /** Most candidates per station given a details lookup. Default 8. */
  detailsPerStation?: number;
  timeoutMs?: number;
  clock?: () => number;
}

export class MarketplaceSource implements RailSource {
  readonly name = 'marketplace';
  private readonly opts: Required<MarketplaceOptions>;

  constructor(opts: MarketplaceOptions) {
    if (!opts.url || !opts.key) throw new Error('marketplace source needs RDM_BOARD_URL and RDM_BOARD_KEY');
    this.opts = {
      fetch: globalThis.fetch as unknown as FetchLike,
      checkDetails: true,
      detailsPerStation: 8,
      timeoutMs: 30_000,
      clock: () => Date.now() / 1000,
      ...opts,
      url: opts.url.replace(/\/+$/, ''),
    };
  }

  private async board(path: string): Promise<{ board: DarwinBoard; readAt: number }> {
    const res = await this.opts.fetch(`${this.opts.url}/${path}`, {
      headers: { 'x-apikey': this.opts.key, accept: 'application/json' },
      signal: AbortSignal.timeout(this.opts.timeoutMs),
    });
    const readAt = Math.floor(this.opts.clock());
    const body = await res.text();
    if (res.status !== 200) throw new SourceError(this.name, res.status, `HTTP ${res.status} for ${path.split('?')[0]}`);
    return { board: JSON.parse(body) as DarwinBoard, readAt };
  }

  /** The board that lists the train's call at `destCrs`. Exposed for tests. */
  arrivalPath(hint: ArrivalHint): string {
    return `GetDepartureBoardByCRS/${hint.destCrs}/${boardTime(hint.sta - 10 * 60)}?numRows=150&timeWindow=120`;
  }

  async arrival(rid: string, hint: ArrivalHint): Promise<ArrivalRead> {
    const { board, readAt } = await this.board(this.arrivalPath(hint));
    const base = { source: this.name, readAt, generatedAt: board.generatedAt };
    const svc = (board.trainServices ?? []).find((s) => s.rid === rid);
    if (!svc) return { ...base, state: 'pending', reason: 'not on the board' };
    // The row is the call at this station. Its cancelled flag is about leaving it: a train
    // terminated short here shows no arrival on this board, so a cancelled row without an
    // actual arrival stays pending rather than reading as "did not happen".
    // That row cannot tell "terminated here" from "cancelled", so ask the board at the
    // train's origin, whose later stops say which.
    const st = stopState({ ...svc, isCancelled: false }, false);
    if (st.state === 'pending' && svc.isCancelled) {
      const from = hint.fromCrs ?? svc.origin?.[0]?.crs;
      const found = from ? await this.arrivalFromOrigin(rid, from, hint) : null;
      if (found) return { ...base, readAt: found.readAt, ...found.state };
      return { ...base, state: 'pending', reason: 'departure cancelled; arrival not shown on this board' };
    }
    return { ...base, ...st };
  }

  /** Paths searched at the origin, newest first, in one-hour windows (a details board stops at 10 services). */
  originPaths(rid: string, fromCrs: string, hint: ArrivalHint): string[] {
    if (hint.std !== undefined) {
      return [`GetDepBoardWithDetails/${fromCrs}/${boardTime(hint.std - 120)}?numRows=10&filterCRS=${hint.destCrs}&filterType=to&timeOffset=0&timeWindow=30`];
    }
    const paths: string[] = [];
    for (let h = 1; h <= 6; h++) {
      const start = hint.sta - h * 3600;
      paths.push(`GetDepBoardWithDetails/${fromCrs}/${boardTime(start)}?numRows=10&filterCRS=${hint.destCrs}&filterType=to&timeOffset=0&timeWindow=60`);
    }
    return paths;
  }

  /** Reads the call at `hint.destCrs` from the board at the train's origin. Null if the run is not found there. */
  async arrivalFromOrigin(rid: string, fromCrs: string, hint: ArrivalHint): Promise<{ state: ArrivalState; readAt: number } | null> {
    for (const path of this.originPaths(rid, fromCrs, hint)) {
      const { board, readAt } = await this.board(path);
      const svc = (board.trainServices ?? []).find((s) => s.rid === rid);
      if (svc) return { state: stopState(callAt(svc.subsequentLocations ?? [], hint.destCrs, hint.sta), !!svc.filterLocationCancelled), readAt };
    }
    return null;
  }

  async upcomingArrivals(q: UpcomingQuery): Promise<Candidate[]> {
    const now = q.now ?? this.opts.clock();
    const lo = now + q.minMinutes * 60;
    const hi = now + q.maxMinutes * 60;
    const out: Candidate[] = [];
    for (const crs of q.stations) {
      let board: DarwinBoard;
      try {
        ({ board } = await this.board(`GetDepartureBoardByCRS/${crs}/${boardTime(lo - 5 * 60)}?numRows=150&timeWindow=${q.maxMinutes - q.minMinutes + 30}`));
      } catch (e) {
        if (e instanceof SourceError) continue;
        throw e;
      }
      const here = (board.trainServices ?? [])
        .map((svc) => candidateFrom(svc, board, crs))
        .filter((c): c is Candidate => !!c && c.sta >= lo && c.sta <= hi)
        .sort((a, b) => a.sta - b.sta);
      if (this.opts.checkDetails) {
        for (const c of here.slice(0, this.opts.detailsPerStation)) {
          c.dividing = await this.dividesAfter(c).catch(() => true);
        }
        for (const c of here.slice(this.opts.detailsPerStation)) c.dividing = true; // unchecked: not offered
      }
      out.push(...here);
    }
    return out.sort((a, b) => a.sta - b.sta);
  }

  /** Whether the train joins or divides at this station or later (the details board shows only later stops). */
  async dividesAfter(c: Candidate): Promise<boolean> {
    if (c.std === undefined) return true;
    const { board } = await this.board(`GetDepBoardWithDetails/${c.destCrs}/${boardTime(c.std - 60)}?numRows=10&timeOffset=0&timeWindow=10`);
    const svc = (board.trainServices ?? []).find((s) => s.rid === c.rid);
    return svc ? isDividing(svc) : true;
  }
}

function candidateFrom(svc: DarwinService, board: DarwinBoard, crs: string): Candidate | null {
  if (svc.isPassengerService === false) return null;
  const sta = darwinTime(svc.sta);
  const stdHere = darwinTime(svc.std);
  const eta = darwinTime(svc.eta);
  const origin = svc.origin?.[0];
  if (!sta || !stdHere || !origin?.crs || origin.crs === crs) return null;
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
    std: londonToEpoch(stdHere),
    terminusCrs: svc.destination?.[0]?.crs ?? '',
    terminates: false,
    dividing: false,
    cancelled: !!svc.isCancelled,
  };
}
