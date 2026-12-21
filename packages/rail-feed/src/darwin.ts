// Shapes shared by both sources. The marketplace staff board and the Huxley 2 relay both
// pass Darwin's LDB staff objects through, with two differences handled here: the relay
// sends enums as numbers and unset times as "0001-01-01T00:00:00"; the marketplace sends
// enums as strings and leaves unset fields out.
import { darwinTime, delaySeconds, londonToEpoch } from './time.ts';
import type { ArrivalState } from './types.ts';

export interface DarwinAssociation {
  category: string | number;
  rid?: string;
}

export interface DarwinStop {
  locationName?: string;
  crs?: string;
  tiploc?: string;
  isPass?: boolean;
  isCancelled?: boolean;
  sta?: string;
  eta?: string;
  ata?: string;
  ataSpecified?: boolean;
  std?: string;
  atd?: string;
  associations?: DarwinAssociation[] | null;
}

export interface DarwinEnd {
  locationName: string;
  crs?: string;
}

export interface DarwinService extends DarwinStop {
  rid: string;
  trainid?: string;
  operator?: string;
  operatorCode?: string;
  isPassengerService?: boolean;
  isCancelled?: boolean;
  filterLocationCancelled?: boolean;
  origin?: DarwinEnd[] | null;
  destination?: DarwinEnd[] | null;
  previousLocations?: DarwinStop[] | null;
  subsequentLocations?: DarwinStop[] | null;
  /** Service lookups (relay `/service/{rid}`) carry every stop here instead. */
  locations?: DarwinStop[] | null;
}

export interface DarwinBoard {
  generatedAt?: string;
  locationName?: string;
  crs?: string;
  trainServices?: DarwinService[] | null;
}

/** Darwin association categories: join 0, divide 1, linked-from 2, linked-to 3, next 4. */
export function isJoinOrDivide(category: string | number): boolean {
  if (typeof category === 'number') return category === 0 || category === 1;
  const c = category.toLowerCase();
  return c === 'join' || c === 'divide';
}

/** True if the train joins or divides at any stop we can see. */
export function isDividing(svc: DarwinService): boolean {
  const lists = [[svc as DarwinStop], svc.previousLocations, svc.subsequentLocations, svc.locations];
  for (const list of lists) {
    for (const stop of list ?? []) {
      for (const a of stop.associations ?? []) if (isJoinOrDivide(a.category)) return true;
    }
  }
  return false;
}

/** Calling points of a service, in order, whichever field they arrived in. */
export function stopsOf(svc: DarwinService): DarwinStop[] {
  if (svc.locations?.length) return svc.locations;
  return [...(svc.previousLocations ?? []), ...(svc.subsequentLocations ?? [])];
}

/**
 * The call at `crs` (not a pass). If the train calls there more than once, the one whose
 * scheduled arrival is nearest `staHint` (Unix seconds).
 */
export function callAt(stops: DarwinStop[], crs: string, staHint?: number): DarwinStop | null {
  const calls = stops.filter((s) => s.crs === crs && !s.isPass);
  if (calls.length <= 1 || staHint === undefined) return calls[0] ?? null;
  const dist = (s: DarwinStop) => {
    const t = darwinTime(s.sta);
    return t ? Math.abs(londonToEpoch(t) - staHint) : Number.MAX_SAFE_INTEGER;
  };
  return calls.slice().sort((a, b) => dist(a) - dist(b))[0];
}

/**
 * Reads the state of one call. An actual arrival time wins over any cancellation flag: a
 * train that was terminated short at this station did arrive here.
 */
export function stopState(stop: DarwinStop | null, serviceCancelled: boolean): ArrivalState {
  if (!stop) return { state: 'did-not-happen', reason: 'does not call at the station' };
  const ata = stop.ataSpecified === false ? null : darwinTime(stop.ata);
  const sta = darwinTime(stop.sta);
  if (ata) {
    if (!sta) return { state: 'pending', reason: 'actual time without a scheduled one' };
    return { state: 'arrived', staLocal: sta, ataLocal: ata, ata: londonToEpoch(ata), delaySeconds: delaySeconds(sta, ata) };
  }
  if (stop.isCancelled) return { state: 'did-not-happen', reason: 'cancelled at the station' };
  if (serviceCancelled) return { state: 'did-not-happen', reason: 'train cancelled' };
  const eta = darwinTime(stop.eta);
  return eta ? { state: 'pending', reason: 'not arrived yet', eta: londonToEpoch(eta) } : { state: 'pending', reason: 'not arrived yet' };
}
