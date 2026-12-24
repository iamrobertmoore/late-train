/** A train due at one of the watched stations soon. Times are Unix seconds. */
export interface Candidate {
  rid: string;
  /** Headcode, for example "1W80". */
  trainid: string;
  operator: string;
  operatorCode: string;
  /** Where the train starts. */
  fromCrs: string;
  fromName: string;
  /** Scheduled departure from `destCrs` (the train goes on), when known. */
  std?: number;
  /** The station whose arrival is measured. */
  destCrs: string;
  destName: string;
  /** Scheduled arrival at `destCrs`, as a Darwin local time and as Unix seconds. */
  staLocal: string;
  sta: number;
  /** The feed's forecast of that arrival when the board was read, Unix seconds, when it gives one. */
  eta?: number;
  /** Where the train itself ends, for information. */
  terminusCrs: string;
  /** The train joins or divides somewhere: avoided, as far stops can sit under another RID. */
  dividing: boolean;
  /** The train ends at `destCrs`. Such trains are not on that station's departure board. */
  terminates: boolean;
  cancelled: boolean;
}

/** What a source needs to find one train's arrival again. */
export interface ArrivalHint {
  destCrs: string;
  /** Scheduled arrival at `destCrs`, Unix seconds. */
  sta: number;
  /** The train's origin and its scheduled departure from there, when known. */
  fromCrs?: string;
  std?: number;
  /** Headcode, for example "1W80", when known. */
  trainid?: string;
}

export type ArrivalState =
  | { state: 'pending'; reason: string; eta?: number }
  | { state: 'arrived'; staLocal: string; ataLocal: string; ata: number; delaySeconds: number }
  | { state: 'did-not-happen'; reason: string };

/** One read of one source. `readAt` is when the answer came back (Unix seconds). */
export type ArrivalRead = ArrivalState & { source: string; readAt: number; generatedAt?: string };

export interface UpcomingQuery {
  /** Stations whose arrivals count. */
  stations: string[];
  /** Arrival between `minMinutes` and `maxMinutes` from `now`. */
  minMinutes: number;
  maxMinutes: number;
  /** Unix seconds; defaults to the clock. */
  now?: number;
}

/** Answers for one train's arrival. */
export interface ArrivalSource {
  readonly name: string;
  arrival(rid: string, hint: ArrivalHint): Promise<ArrivalRead>;
}

/** Also lists the trains coming up. */
export interface RailSource extends ArrivalSource {
  upcomingArrivals(q: UpcomingQuery): Promise<Candidate[]>;
}

export type FetchLike = (url: string, init?: { headers?: Record<string, string>; signal?: AbortSignal }) => Promise<{
  status: number;
  text(): Promise<string>;
}>;

export class SourceError extends Error {
  readonly status: number;
  readonly source: string;
  constructor(source: string, status: number, message: string) {
    super(`${source}: ${message}`);
    this.source = source;
    this.status = status;
  }
}
