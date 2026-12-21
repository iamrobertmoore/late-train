/** Everything the screens show, read from testnet and refreshed by polling. */
import { POLL_MS } from "./config";
import { EventFeed } from "./chain/events";
import { mapLimit, marketCount, readMarket, readOracleConfig, readOracleEvent, readPool, type PoolState } from "./chain/reads";
import type { MarketRecord, OracleRecord } from "./lib/model";
import type { OracleConfig } from "./lib/oracle";

export interface State {
  markets: Map<number, MarketRecord>;
  oracle: Map<number, OracleRecord>;
  pool?: PoolState;
  oracleCfg?: OracleConfig;
  events: EventFeed;
  /** When the last full read finished, unix seconds. */
  updatedAt?: number;
  error?: string;
  loaded: boolean;
}

type Listener = (s: State) => void;

const events = new EventFeed();
export const state: State = { markets: new Map(), oracle: new Map(), events, loaded: false };

const eventIds = new Map<number, Awaited<ReturnType<typeof readMarket>>["event"]>();
const listeners = new Set<Listener>();
let watched: number | undefined;
let timer: ReturnType<typeof setTimeout> | undefined;
let polling = false;

export function subscribe(fn: Listener): () => void {
  listeners.add(fn);
  return () => listeners.delete(fn);
}

function emit(): void {
  for (const fn of listeners) fn(state);
}

/** Asks the store to keep the oracle read fresh for one market (the open detail page). */
export function watch(id: number | undefined): void {
  watched = id;
  if (id !== undefined && !state.oracle.has(id)) void refresh();
}

const now = () => Math.floor(Date.now() / 1000);

/** Markets whose oracle event is worth reading: open ones near or past their close, and the watched one. */
function needsOracle(m: MarketRecord): boolean {
  if (m.id === watched) return true;
  if (m.status !== "Open") return !state.oracle.has(m.id);
  return now() >= m.closesAt - 120;
}

async function poll(): Promise<void> {
  const count = await marketCount();
  const ids = Array.from({ length: count }, (_, i) => i).filter((i) => {
    const m = state.markets.get(i);
    return !m || m.status === "Open";
  });
  await mapLimit(ids, 4, async (id) => {
    const { record, event } = await readMarket(id);
    state.markets.set(id, record);
    eventIds.set(id, event);
  });

  const oracleIds = [...state.markets.values()].filter(needsOracle).map((m) => m.id);
  await mapLimit(oracleIds, 4, async (id) => {
    const ev = eventIds.get(id);
    if (ev) state.oracle.set(id, await readOracleEvent(ev));
  });

  const [pool, cfg] = await Promise.all([readPool(), state.oracleCfg ? Promise.resolve(state.oracleCfg) : readOracleConfig()]);
  state.pool = pool;
  state.oracleCfg = cfg;
}

export async function refresh(): Promise<void> {
  if (polling) return;
  polling = true;
  try {
    await poll();
    state.error = undefined;
    state.updatedAt = now();
    state.loaded = true;
  } catch (err) {
    state.error = err instanceof Error ? err.message : String(err);
  } finally {
    polling = false;
    emit();
  }
  // Transaction links fill in behind the board; they never hold it up.
  events.sync().then(emit, () => undefined);
}

export function start(): void {
  const loop = async () => {
    if (document.visibilityState === "visible") await refresh();
    timer = setTimeout(loop, POLL_MS);
  };
  if (timer === undefined) void loop();
  document.addEventListener("visibilitychange", () => {
    if (document.visibilityState === "visible") void refresh();
  });
}
