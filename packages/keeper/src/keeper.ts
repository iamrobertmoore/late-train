import type { Event as OracleEvent } from 'event-oracle-client';
import type { Market } from 'market-client';
import { BackedUpSource, MarketplaceSource, RelaySource, openTrust, trustEnv, type ArrivalRead, type Candidate, type ArrivalSource, type TrustStream } from 'rail-feed';
import { ContractError, nativeOf, short, sleep, type Chain, type Decision } from './chain.ts';
import { OPEN_DEFAULTS, STATIONS } from './config.ts';
import { log } from './log.ts';
import { atMealtime, describeRead, fmtUsdc, fmtValue, labelOf, pickLater, pickTrains, repeatsRefused, routeOf, shouldReport, spans, valueOf, whyClose, type OwnRead } from './pick.ts';
import { fmtPrice, loadPunctuality, operatorFor, pricesBps, seedPlan, type PunctualityTable, type RouteStats, type SeedPlan } from './prior.ts';
import { keypair } from './secrets.ts';
import { aggregateStats, type Stats, type StatsEvent, type StatsMarket } from './stats.ts';
import { BATCH, bytesKey, decodeAs, progress, readEntries, storageKey, u64Key } from './ledger.ts';
import { eventIdOf, openRecords, parseSubject, saveState, subjectFor, type MarketRecord, type Reporter, type State } from './state.ts';

type Tagged = { tag: string };

/** The parts of a pay-on-arrival deal the keeper reads. */
type Deal = { oracle: string; token: string; event: Buffer; released: boolean; amount: bigint; recipient: string; sender: string; refund_at: bigint };

export interface ChainReader {
  marketCount(): Promise<number>;
  market(i: number): Promise<{ event: Buffer; route: string; label: string; closes_at: bigint; status: Tagged; outcome?: bigint | null }>;
  event(id: Buffer): Promise<{ subject: string; not_before: bigint; status: Tagged }>;
}

/** Matches the market contract's `EXPIRE_AFTER`: a market with no outcome this long after closing is refunded. */
export const EXPIRE_AFTER_S = 6 * 60 * 60;

/** A market this close to closing on its own is left to do so. */
const CLOSE_LEAD_S = 30;

/** A train due sooner than this has its forecast checked every tick. */
const NEAR_CHECK_S = 60 * 60;

/** The most a search for later trains may ask of the feed and of a tick: stations per part of the window, seconds. */
const LATER_ROUNDS = 3;
const LATER_SEARCH_S = 60;

/** Trains due within the near window or sooner, and those due beyond it. Each has its own number of markets to keep open. */
type Pool = 'near' | 'later';

/** The price limit for opening trains: the env value when it is a positive number, else the default. */
export function maxOpenXlm(env: string | undefined): number {
  const n = Number(env);
  return env && Number.isFinite(n) && n > 0 ? n : OPEN_DEFAULTS.maxOpenXlm;
}

/** Markets a rebuild reads back: about 12 hours' worth at the busiest rate seen (35 an hour). */
export const REBUILD_WINDOW = 420;

const MARKET_STATUS: Record<string, MarketRecord['status']> = {
  Open: 'open',
  SettledLate: 'settled-late',
  SettledOnTime: 'settled-on-time',
  Void: 'void',
};

/**
 * Rebuilds the market records from chain: every market whose oracle subject names a train
 * (`gb-rail:arr:<rid>:<CRS>`). Transaction hashes already known locally are kept.
 *
 * Only the newest `window` markets are read, plus any the local file still has as unsettled: a market
 * expires six hours after it closes, so nothing older can need the keeper, and a rebuild stays quick
 * however long the list grows. Older known records are kept as they were.
 */
export async function rebuildFromChain(reader: ChainReader, known: Record<string, MarketRecord> = {}, window = REBUILD_WINDOW): Promise<Record<string, MarketRecord>> {
  const n = await reader.marketCount();
  const first = Math.max(0, n - window);
  const older = Object.values(known).filter((m) => m.market < first);
  const out: Record<string, MarketRecord> = Object.fromEntries(older.map((m) => [String(m.market), m]));
  const ids = [...older.filter((m) => m.status === 'open' || m.status === 'decided').map((m) => m.market), ...Array.from({ length: n - first }, (_, i) => first + i)];
  const readOne = async (i: number) => {
    const m = await reader.market(i);
    const ev = await reader.event(m.event);
    const parsed = parseSubject(ev.subject);
    if (!parsed) return;
    const [fromCrs] = m.route.split('-');
    const prev = known[String(i)];
    const status = MARKET_STATUS[m.status.tag] ?? 'open';
    out[String(i)] = {
      ...(prev ?? { tx: { reports: [] } }),
      market: i,
      event: Buffer.from(m.event).toString('hex'),
      subject: ev.subject,
      rid: parsed.rid,
      fromCrs,
      destCrs: parsed.destCrs,
      sta: Number(ev.not_before) + OPEN_DEFAULTS.notBeforeSeconds,
      closesAt: Number(m.closes_at),
      notBefore: Number(ev.not_before),
      label: m.label,
      route: m.route,
      status: status === 'open' && ev.status.tag === 'Final' ? 'decided' : status,
      outcome: m.outcome !== undefined && m.outcome !== null ? String(m.outcome) : prev?.outcome,
    };
  };
  const queue = ids.slice();
  await Promise.all(Array.from({ length: 4 }, async () => {
    for (let i = queue.shift(); i !== undefined; i = queue.shift()) await readOne(i);
  }));
  return out;
}

/** Entries of the oracle's reads map, whichever shape the client decoded it to. */
export function readsOf(reads: unknown): [string, { value: bigint; observed_at: bigint }][] {
  if (!reads) return [];
  if (reads instanceof Map) return [...reads.entries()];
  if (Array.isArray(reads)) return reads as [string, { value: bigint; observed_at: bigint }][];
  return Object.entries(reads as Record<string, { value: bigint; observed_at: bigint }>);
}

export interface KeeperOptions {
  stations?: string[];
  minMinutes?: number;
  maxMinutes?: number;
  /** `open` prints what it would seed and list, sends nothing and writes no state. */
  dryRun?: boolean;
}

/** What listing one train would do: the route's record, any seed, and the prices it would list at. */
export interface ListingPlan {
  route: string;
  trainid: string;
  operator: string;
  label: string;
  record: RouteStats;
  prior: { operator: string; by: 'code' | 'name' | 'national'; late: number; total: number; lateShare: number };
  seed: SeedPlan;
  priceLateBps: number;
  priceOnTimeBps: number;
}

export class Keeper {
  private marketplaceSource?: MarketplaceSource;
  private relaySource?: RelaySource;
  private trust?: TrustStream;
  private reporterB?: ArrivalSource;
  private maxAge?: number;
  private marginBps?: number;
  private punctuality?: PunctualityTable;
  /** When later trains were last searched for, and when each market's forecast was last checked, Unix seconds. */
  private searchedLater = 0;
  private readonly checked = new Map<number, number>();
  readonly chain: Chain;
  readonly state: State;
  readonly path: string;
  readonly o: KeeperOptions;

  constructor(chain: Chain, state: State, path: string, o: KeeperOptions = {}) {
    this.chain = chain;
    this.state = state;
    this.path = path;
    this.o = o;
  }

  get marketplace(): MarketplaceSource {
    this.marketplaceSource ??= new MarketplaceSource({ url: process.env.RDM_BOARD_URL ?? '', key: process.env.RDM_BOARD_KEY ?? '', checkDetails: false });
    return this.marketplaceSource;
  }

  get relay(): RelaySource {
    this.relaySource ??= new RelaySource(process.env.RELAY_URL ? { url: process.env.RELAY_URL } : {});
    return this.relaySource;
  }

  /**
   * Reporter B reads Network Rail's TRUST movements when TRUST_* is set, with the relay behind
   * them. Without those settings it reads the relay. The stream opens on first use.
   */
  source(who: Reporter): ArrivalSource {
    if (who === 'a') return this.marketplace;
    if (this.reporterB) return this.reporterB;
    const env = trustEnv(process.env);
    if (env) this.trust = openTrust(env, { log });
    return (this.reporterB = this.trust ? new BackedUpSource(this.trust.source, this.relay) : this.relay);
  }

  /** Closes the movements stream, so a one-off command can end. */
  async close() {
    await this.trust?.close();
  }

  save() {
    if (this.o.dryRun) return;
    saveState(this.path, this.state);
  }

  reader(): ChainReader {
    return {
      marketCount: async () => Number(await this.chain.readMarket('market_count', (c) => c.market_count())),
      market: (i) => this.chain.readMarket(`market ${i}`, (c) => c.market({ market: BigInt(i) })),
      event: (id) => this.chain.readOracle('event', (c) => c.event({ event: id })),
    };
  }

  async rebuild() {
    this.state.markets = await rebuildFromChain(this.reader(), this.state.markets);
    this.save();
    log(`rebuilt ${Object.keys(this.state.markets).length} train markets from chain`);
  }

  // ----- open -----

  private poolOf(sta: number): Pool {
    return sta <= Date.now() / 1000 + (this.o.maxMinutes ?? OPEN_DEFAULTS.maxMinutes) * 60 ? 'near' : 'later';
  }

  /** Unsettled markets in one pool. A train opened hours ahead counts as near once it is due that soon. */
  private inPool(pool: Pool): MarketRecord[] {
    return openRecords(this.state).filter((m) => this.poolOf(m.sta) === pool);
  }

  private takingStakes(pool: Pool): MarketRecord[] {
    return this.inPool(pool).filter((m) => m.closesAt > Date.now() / 1000);
  }

  private pendingIn(pool: Pool) {
    return Object.entries(this.state.pending).filter(([, p]) => this.poolOf((p.candidate as Candidate).sta) === pool);
  }

  /** Every train that has a market, or a listing on its way. None is ever listed twice. */
  private knownRids(): Set<string> {
    return new Set([...Object.values(this.state.markets).map((m) => m.rid), ...Object.values(this.state.pending).map((p) => (p.candidate as Candidate).rid)]);
  }

  /** Whether to pay for new oracle events now. */
  private async mayOpen(pool: Pool): Promise<boolean> {
    // Every train opened pays for an oracle event before it is listed. While one of those is
    // still unlisted, listing may be failing for all of them: pay for no more until it clears.
    const waiting = this.pendingIn(pool).length;
    if (waiting) {
      log(`open: ${waiting} opened on the oracle but not listed yet; opening nothing new, still settling`);
      return false;
    }
    const cap = maxOpenXlm(process.env.KEEPER_MAX_OPEN_XLM);
    const cost = await this.chain.openCostXlm(keypair('admin'));
    if (cost > cap) {
      log(`open: an oracle event costs ${cost.toFixed(1)} XLM now, over the ${cap} XLM limit; opening nothing, still settling`);
      return false;
    }
    return true;
  }

  async open(max = OPEN_DEFAULTS.max) {
    const dry = !!this.o.dryRun;
    if (!dry) await this.finishPending('near', max - this.takingStakes('near').length);
    const backable = this.takingStakes('near');
    // A dry run plans up to `max` trains whatever is already open.
    const need = dry ? max : max - backable.length;
    if (need <= 0) {
      log(`open: ${backable.length} markets still taking stakes, none needed`);
      return [];
    }
    if (!dry && !(await this.mayOpen('near'))) return [];
    const takenRoutes = new Set(this.inPool('near').map((m) => m.route));
    const takenRids = this.knownRids();
    const stations = shuffle(this.o.stations ?? STATIONS);
    const minMinutes = this.o.minMinutes ?? OPEN_DEFAULTS.minMinutes;
    const maxMinutes = this.o.maxMinutes ?? OPEN_DEFAULTS.maxMinutes;
    const opened: MarketRecord[] = [];
    const plans: ListingPlan[] = [];
    const done = () => opened.length + plans.length;
    let failed = false;
    // Look a few stations at a time, so a quiet hour still fills while a busy one is cheap.
    for (let i = 0; i < stations.length && done() < need && !failed; i += 4) {
      const batch = stations.slice(i, i + 4);
      const cands = await this.marketplace.upcomingArrivals({ stations: batch, minMinutes, maxMinutes, now: Date.now() / 1000 }).catch((e) => {
        log(`open: marketplace boards ${batch.join(',')} failed: ${short(e)}`);
        return [] as Candidate[];
      });
      const picks = pickTrains(cands, { max: need - done() + 2, now: Date.now() / 1000, minMinutes, maxMinutes, takenRoutes, takenRids });
      for (const c of picks) {
        if (done() >= need || failed) break;
        takenRids.add(c.rid);
        const why = await this.vet(c);
        if (why) {
          log(`open: skip ${c.trainid} ${routeOf(c)}: ${why}`);
          continue;
        }
        if (dry) {
          const plan = await this.planListing(c, true).catch((e) => {
            log(`open (dry run): ${c.trainid} ${routeOf(c)} failed: ${short(e)}`);
            return null;
          });
          if (plan) {
            plans.push(plan);
            takenRoutes.add(plan.route);
            log(`open (dry run): would ${describePlan(plan)}`);
          }
          continue;
        }
        const rec = await this.openMarket(c).catch((e) => {
          log(`open: ${c.trainid} ${routeOf(c)} failed, stopping this pass: ${short(e)}`);
          failed = true;
          return null;
        });
        if (rec) {
          opened.push(rec);
          takenRoutes.add(rec.route);
        }
      }
    }
    if (dry) {
      log(`open (dry run): planned ${plans.length} of ${need}; nothing sent, no state written`);
      return plans;
    }
    log(`open: opened ${opened.length} of ${need} wanted`);
    return opened;
  }

  /**
   * Keeps up to `max` markets open on trains due hours ahead, for anyone who wants to back or pay on a train
   * before leaving home, and a few more to one station at mealtimes (`mealStation`). Finding none, as in the evening, is normal and logs nothing.
   */
  async openLater(max = OPEN_DEFAULTS.later) {
    const dry = !!this.o.dryRun;
    const meals = max > 0 && (this.o.stations ?? STATIONS).includes(OPEN_DEFAULTS.mealStation) ? OPEN_DEFAULTS.meals : 0;
    if (!dry) await this.finishPending('later', max + meals - this.takingStakes('later').length);
    const isMeal = (c: Pick<Candidate, 'sta' | 'destCrs'>) => c.destCrs === OPEN_DEFAULTS.mealStation && atMealtime(c.sta);
    const all = dry ? [] : this.takingStakes('later');
    // The first few trains to the meal station at mealtimes have places of their own; the rest share the others.
    const mealsHeld = all.filter(isMeal).slice(0, meals);
    const held = all.filter((m) => !mealsHeld.includes(m));
    const now = Date.now() / 1000;
    if ((held.length >= max && mealsHeld.length >= meals) || now - this.searchedLater < OPEN_DEFAULTS.laterEverySeconds) return [];
    this.searchedLater = now;
    if (!dry && !(await this.mayOpen('later'))) return [];
    const opened: (MarketRecord | ListingPlan)[] = [];
    const take = async (c: Candidate) => {
      const why = await this.vet(c);
      if (why) {
        log(`open later: skip ${c.trainid} ${routeOf(c)}: ${why}`);
        return false;
      }
      try {
        const got = dry ? await this.planListing(c, true) : await this.openMarket(c);
        if (!got) return false;
        opened.push(got);
        if (dry) log(`open later (dry run): would ${describePlan(got as ListingPlan)}`);
        return true;
      } catch (e) {
        throw new Error(`${c.trainid} ${routeOf(c)} failed, stopping this search: ${short(e)}`);
      }
    };
    await this.searchLater(meals, mealsHeld, take, { stations: [OPEN_DEFAULTS.mealStation], fits: isMeal });
    await this.searchLater(max, held, take);
    if (dry) log(`open later (dry run): planned ${opened.length} of ${max + meals}; nothing sent, no state written`);
    else if (opened.length) log(`open later: opened ${opened.length} of ${Math.max(0, max - held.length) + meals - mealsHeld.length} wanted`);
    return opened;
  }

  /**
   * Offers trains due hours ahead to `take`, best first, until `max` are held with those in `held`. It reads one
   * station's board for each part of the window, and another round of stations only while there is still room.
   */
  private async searchLater(max: number, held: Pick<Candidate, 'sta' | 'fromCrs' | 'destCrs'>[], take: (c: Candidate) => Promise<boolean>, only?: { stations: string[]; fits: (c: Candidate) => boolean }) {
    if (held.length >= max) return;
    const now = Date.now() / 1000;
    const minMinutes = Math.max(OPEN_DEFAULTS.laterMinMinutes, this.o.maxMinutes ?? OPEN_DEFAULTS.maxMinutes);
    const maxMinutes = OPEN_DEFAULTS.laterMaxMinutes;
    const have = held.slice();
    const takenRids = this.knownRids();
    const stations = only?.stations ?? shuffle(this.o.stations ?? STATIONS);
    // Whether any minute of this piece of the window is one the search is for.
    const worth = (from: number, to: number) => !only || Array.from({ length: Math.ceil((to - from) / 10) + 1 }, (_, i) => now + Math.min(to, from + i * 10) * 60).some((sta) => only.fits({ sta, destCrs: stations[0] } as Candidate));
    const overTime = () => Date.now() / 1000 - now > LATER_SEARCH_S;
    let tries = max - have.length + 6;
    for (let round = 0; round < Math.min(LATER_ROUNDS, stations.length) && have.length < max; round++) {
      const cands: Candidate[] = [];
      for (const [i, [from, to]] of spans(minMinutes, maxMinutes).entries()) {
        if (overTime()) return;
        if (!worth(from, to)) continue;
        cands.push(...(await this.marketplace.upcomingArrivals({ stations: [stations[(round + i) % stations.length]], minMinutes: from, maxMinutes: to, now })).filter((c) => !only || only.fits(c)));
      }
      while (have.length < max) {
        const c = pickLater(cands, have, { now, minMinutes, maxMinutes, want: max, takenRids });
        if (!c) break;
        if (overTime() || tries-- <= 0) return;
        takenRids.add(c.rid);
        if (await take(c)) have.push(c);
      }
    }
  }

  private async margin(): Promise<number> {
    this.marginBps ??= Number((await this.chain.readMarket('params', (c) => c.params())).margin_bps);
    return this.marginBps;
  }

  private table(): PunctualityTable {
    this.punctuality ??= loadPunctuality();
    return this.punctuality;
  }

  /**
   * The route's record on the contract, the operator's prior, whether to seed, and the prices
   * the listing would fix. With `simulate`, a seed is simulated (signed as the admin) but not sent.
   */
  async planListing(c: Candidate, simulate = false): Promise<ListingPlan> {
    const route = routeOf(c);
    const record = await this.chain.readMarket(`route ${route}`, (m) => m.route({ route }));
    const match = operatorFor(this.table(), c);
    const seed = seedPlan(record, match.entry.prior);
    if (simulate && seed.seed) {
      await this.chain.readMarket(`seed_route ${route} (simulate)`, (m) => m.seed_route({ route, late: seed.late, total: seed.total }));
    }
    const p = pricesBps(seed.seed ? seed : record, await this.margin());
    return {
      route,
      trainid: c.trainid,
      operator: c.operator,
      label: labelOf(c),
      record: { late: record.late, total: record.total },
      prior: { operator: match.entry.name, by: match.by, late: match.entry.prior.late, total: match.entry.prior.total, lateShare: match.entry.lateShare },
      seed,
      priceLateBps: p.late,
      priceOnTimeBps: p.onTime,
    };
  }

  /** Seeds a route with no record from its operator's punctuality, before its first listing. Never blocks the listing. */
  private async seedRoute(c: Candidate) {
    try {
      const plan = await this.planListing(c);
      if (!plan.seed.seed) return;
      const { late, total } = plan.seed;
      const r = await this.chain.writeMarket(`seed_route ${plan.route}`, keypair('admin'), (m) => m.seed_route({ route: plan.route, late, total }));
      log(`open: seeded ${plan.route} with ${late} late of ${total} from ORR ${plan.prior.operator} (${(plan.prior.lateShare * 100).toFixed(1)}% 5+ min late, matched by ${plan.prior.by}); lists at late ${fmtPrice(plan.priceLateBps)}, on time ${fmtPrice(plan.priceOnTimeBps)}; tx ${r.hash}`);
    } catch (e) {
      log(`open: seeding ${routeOf(c)} failed, listing on its record as it is: ${short(e)}`);
    }
  }

  /** Lists what `open` would pick now, without opening anything. */
  async scan(max = OPEN_DEFAULTS.max, later = OPEN_DEFAULTS.later) {
    const now = Date.now() / 1000;
    const minMinutes = this.o.minMinutes ?? OPEN_DEFAULTS.minMinutes;
    const maxMinutes = this.o.maxMinutes ?? OPEN_DEFAULTS.maxMinutes;
    const cands = await this.marketplace.upcomingArrivals({ stations: this.o.stations ?? STATIONS, minMinutes, maxMinutes, now });
    const picks = pickTrains(cands, { max, now, minMinutes, maxMinutes });
    log(`scan: ${cands.length} trains call and go on at the watched stations in the window; would try:`);
    const show = async (c: Candidate) => {
      const why = await this.vet(c);
      log(`  ${labelOf(c)}  ${c.trainid} ${c.operator} rid ${c.rid} ${routeOf(c)} vet: ${why ?? 'ok'}`);
      return !why;
    };
    for (const c of picks) await show(c);
    log(`scan: ${later} wanted ${OPEN_DEFAULTS.laterMinMinutes / 60} to ${OPEN_DEFAULTS.laterMaxMinutes / 60} hours ahead; would try:`);
    await this.searchLater(later, [], show);
    return picks;
  }

  /** Reasons not to open a market on this train, or null. Both sources must see it. */
  private async vet(c: Candidate): Promise<string | null> {
    try {
      if (await this.marketplace.dividesAfter(c)) return 'joins or divides (marketplace)';
      const s = await this.relay.service(c.rid);
      if (!s.found) return 'relay does not know it';
      if (s.dividing) return 'joins or divides (relay)';
      if (!s.callsAt.includes(c.destCrs)) return `relay has no call at ${c.destCrs}`;
      return null;
    } catch (e) {
      return `check failed: ${short(e)}`;
    }
  }

  async openMarket(c: Candidate): Promise<MarketRecord | null> {
    const admin = keypair('admin');
    const subject = subjectFor(c.rid, c.destCrs);
    const event = eventIdOf(subject);
    const hex = event.toString('hex');
    const notBefore = c.sta - OPEN_DEFAULTS.notBeforeSeconds;
    const closesAt = c.sta - OPEN_DEFAULTS.closeBeforeSeconds;
    if (closesAt <= Date.now() / 1000 + 60) return null;
    if (Object.values(this.state.markets).some((m) => m.event === hex)) return null;
    this.state.pending[hex] = { subject, candidate: c };
    this.save();
    let openTx: string | undefined;
    try {
      const r = await this.chain.writeOracle(`open ${subject}`, admin, (o) => o.open({ subject, not_before: BigInt(notBefore), dispute_window: 0n }));
      openTx = r.hash;
      if (Buffer.from(r.result).toString('hex') !== hex) throw new Error('oracle returned a different event id');
    } catch (e) {
      if (!(e instanceof ContractError && e.label === 'EventExists')) throw e;
      log(`open: ${subject} already open on the oracle; listing it`);
    }
    this.state.pending[hex].openTx = openTx;
    this.save();
    return this.listMarket(c, subject, event, openTx);
  }

  private async listMarket(c: Candidate, subject: string, event: Buffer, openTx?: string): Promise<MarketRecord> {
    const admin = keypair('admin');
    const hex = event.toString('hex');
    const route = routeOf(c);
    const label = labelOf(c);
    const closesAt = c.sta - OPEN_DEFAULTS.closeBeforeSeconds;
    await this.seedRoute(c);
    // The signed hash is saved before sending, so a keeper stopped mid-send finds this
    // listing by hash on its next run instead of listing the train again.
    const r = await this.chain.writeMarket(
      `list ${route}`,
      admin,
      (m) => m.list({ event, route, label, closes_at: BigInt(closesAt), late_after: BigInt(OPEN_DEFAULTS.lateAfterSeconds) }),
      undefined,
      (hash) => {
        if (this.state.pending[hex]) Object.assign(this.state.pending[hex], { listTx: hash, listSignedAt: Math.floor(Date.now() / 1000) });
        this.save();
      },
    );
    return this.recordListing(c, subject, hex, Number(r.result), openTx, r.hash);
  }

  private recordListing(c: Candidate, subject: string, hex: string, id: number, openTx: string | undefined, listTx: string | undefined): MarketRecord {
    const route = routeOf(c);
    const label = labelOf(c);
    const closesAt = c.sta - OPEN_DEFAULTS.closeBeforeSeconds;
    const rec: MarketRecord = {
      market: id,
      event: hex,
      subject,
      rid: c.rid,
      trainid: c.trainid,
      fromCrs: c.fromCrs,
      destCrs: c.destCrs,
      sta: c.sta,
      staLocal: c.staLocal,
      closesAt,
      notBefore: c.sta - OPEN_DEFAULTS.notBeforeSeconds,
      label,
      route,
      status: 'open',
      tx: { open: openTx, list: listTx, reports: [] },
    };
    this.state.markets[String(id)] = rec;
    delete this.state.pending[hex];
    this.save();
    log(`open: market ${id} "${label}" ${c.trainid} ${c.operator} rid ${c.rid} open ${openTx ?? '(existing)'} list ${listTx}`);
    return rec;
  }

  /** Lists one pool's events that were opened on the oracle but whose listing never confirmed. */
  private async finishPending(pool: Pool, room: number) {
    const waiting = this.pendingIn(pool);
    if (!waiting.length) return;
    for (const [hex, p] of waiting) {
      const c = p.candidate as Candidate;
      if (Object.values(this.state.markets).some((m) => m.event === hex) || c.sta - OPEN_DEFAULTS.closeBeforeSeconds <= Date.now() / 1000 + 60) {
        delete this.state.pending[hex];
        continue;
      }
      // A listing that was signed: find out by hash what became of it.
      if (p.listTx) {
        const t = await this.chain.lookup(p.listTx);
        if (t.status === 'success') {
          this.recordListing(c, p.subject, hex, Number(t.returnValue ? (nativeOf(t.returnValue) as bigint) : -1), p.openTx, p.listTx);
          continue;
        }
        // Not seen yet and still inside its validity window (five minutes): it may land.
        if (t.status === 'not-found' && Date.now() / 1000 - (p.listSignedAt ?? 0) < 360) continue;
        delete p.listTx;
      }
      // Was it listed some other way? Look at the newest markets on chain before listing again.
      const reader = this.reader();
      const n = await reader.marketCount();
      let found = false;
      for (let i = n - 1; i >= Math.max(0, n - 12); i--) {
        const m = await reader.market(i);
        if (Buffer.from(m.event).toString('hex') === hex) {
          found = true;
          break;
        }
      }
      if (found) {
        log(`open: ${p.subject} was listed already; run "keeper rebuild" to record it`);
        delete this.state.pending[hex];
        continue;
      }
      if (room <= 0) continue;
      try {
        await this.chain.readOracle('event', (o) => o.event({ event: Buffer.from(hex, 'hex') }));
      } catch {
        delete this.state.pending[hex];
        continue;
      }
      try {
        if (await this.listMarket(c, p.subject, Buffer.from(hex, 'hex'), p.openTx)) room--;
      } catch (e) {
        log(`open: listing ${p.subject} failed: ${short(e)}`);
        room = 0;
      }
    }
    this.save();
  }

  // ----- close early -----

  /**
   * Stops new stakes on a train once its live forecast no longer matches the price it was listed at.
   * Stakes already placed keep their price and settle as usual. A train more than an hour away is checked
   * every ten minutes, a nearer one every time.
   */
  async closeEarly() {
    const now = Date.now() / 1000;
    const due = (m: MarketRecord) => m.sta - now <= NEAR_CHECK_S || now - (this.checked.get(m.market) ?? 0) >= OPEN_DEFAULTS.laterEverySeconds;
    const taking = Object.values(this.state.markets).filter((m) => m.status === 'open' && !m.tx.close && now < m.closesAt - CLOSE_LEAD_S && due(m));
    for (const m of taking) this.checked.set(m.market, now);
    const admin = keypair('admin');
    const feed = this.source('a');
    const looks = await Promise.all(taking.map(async (rec) => {
      try {
        return { rec, why: whyClose(await feed.arrival(rec.rid, { destCrs: rec.destCrs, sta: rec.sta, fromCrs: rec.fromCrs, trainid: rec.trainid }), rec.sta) };
      } catch (e) {
        log(`close: market ${rec.market} forecast unread: ${short(e)}`);
        return { rec, why: null };
      }
    }));
    for (const { rec, why } of looks) {
      if (!why) continue;
      try {
        const res = await this.chain.writeMarket(`close market ${rec.market}`, admin, (c) => c.close({ market: BigInt(rec.market) }));
        const m = await this.chain.readMarket(`market ${rec.market}`, (c) => c.market({ market: BigInt(rec.market) }));
        rec.tx.close = res.hash;
        rec.closesAt = Number(m.closes_at);
        this.save();
        log(`close: market ${rec.market} "${rec.label}" ${why}; no new stakes, tx ${res.hash}`);
      } catch (e) {
        log(`close: market ${rec.market} failed: ${short(e)}`);
      }
    }
  }

  // ----- report -----

  private async oracleMaxAge(): Promise<number> {
    this.maxAge ??= Number((await this.chain.readOracle('config', (o) => o.config())).max_age);
    return this.maxAge;
  }

  async report(who: Reporter) {
    const kp = keypair(who);
    const me = kp.publicKey();
    const src = this.source(who);
    const maxAge = await this.oracleMaxAge();
    const now = Date.now() / 1000;
    const due = Object.values(this.state.markets).filter((m) => m.status === 'open' && now >= m.sta && now < m.sta + OPEN_DEFAULTS.giveUpSeconds);
    for (const rec of due) {
      const event = Buffer.from(rec.event, 'hex');
      try {
        const ev = await this.chain.readOracle('event', (o) => o.event({ event }));
        if (ev.status.tag !== 'Open') {
          rec.status = 'decided';
          this.save();
          continue;
        }
        let read: ArrivalRead;
        try {
          read = await src.arrival(rec.rid, { destCrs: rec.destCrs, sta: rec.sta, fromCrs: rec.fromCrs, trainid: rec.trainid });
        } catch (e) {
          log(`report ${who}: market ${rec.market} ${src.name} read failed: ${short(e)}`);
          continue;
        }
        const value = valueOf(read);
        if (value === null) {
          log(`report ${who}: market ${rec.market} ${rec.trainid ?? rec.rid} at ${rec.destCrs}: ${describeRead(read)}`);
          continue;
        }
        const ownRaw = readsOf(ev.reads).find(([k]) => k === me)?.[1];
        const own: OwnRead | undefined = ownRaw ? { value: BigInt(ownRaw.value), observedAt: Number(ownRaw.observed_at) } : undefined;
        if (!shouldReport(value, own, Date.now() / 1000, maxAge)) continue;
        if (repeatsRefused(rec.tx.reports, who, value)) continue;
        const check = (r: Tagged): Decision => (r.tag === 'RefusedFuture' ? 'wait' : r.tag === 'RefusedStale' || r.tag === 'RefusedEarly' ? 'skip' : 'send');
        const res = await this.chain.writeOracle(`report ${who} market ${rec.market}`, kp, (o) =>
          o.report({ reporter: me, event, value, observed_at: BigInt(read.readAt) }), check);
        if (res.skipped) {
          log(`report ${who}: market ${rec.market} not sent, simulation said ${res.result.tag}`);
          continue;
        }
        rec.tx.reports.push({ by: who, hash: res.hash!, value: String(value), observedAt: read.readAt, result: res.result.tag, read: `${read.source}: ${describeRead(read)}` });
        if (res.result.tag === 'Decided') rec.status = 'decided';
        if (res.result.tag === 'RefusedDisagree') (rec.notes ??= []).push(`reads disagreed at ${new Date().toISOString()} (${who} sent ${fmtValue(value)})`);
        this.save();
        log(`report ${who}: market ${rec.market} ${rec.trainid ?? rec.rid} ${read.source} ${describeRead(read)} -> ${fmtValue(value)} ${res.result.tag} tx ${res.hash}`);
      } catch (e) {
        log(`report ${who}: market ${rec.market} failed: ${short(e)}`);
      }
    }
  }

  // ----- settle -----

  async settle() {
    const admin = keypair('admin');
    for (const rec of openRecords(this.state)) {
      if (Date.now() / 1000 < rec.sta) continue;
      try {
        const m = await this.chain.readMarket(`market ${rec.market}`, (c) => c.market({ market: BigInt(rec.market) }));
        if (m.status.tag !== 'Open') {
          rec.status = MARKET_STATUS[m.status.tag];
          rec.outcome = m.outcome !== undefined && m.outcome !== null ? String(m.outcome) : rec.outcome;
          this.save();
          continue;
        }
        const out = await this.chain.readOracle('outcome', (o) => o.outcome({ event: Buffer.from(rec.event, 'hex') }));
        if (!out) {
          // No final outcome long after the train was due: refund every stake rather than lock it.
          if (Date.now() / 1000 >= rec.closesAt + EXPIRE_AFTER_S) {
            const res = await this.chain.writeMarket(`expire market ${rec.market}`, admin, (c) => c.expire({ market: BigInt(rec.market) }));
            rec.status = 'void';
            rec.tx.settle = res.hash;
            this.save();
            log(`expire: market ${rec.market} "${rec.label}" had no outcome ${EXPIRE_AFTER_S / 3600} h after closing; stakes refunded, tx ${res.hash}`);
          }
          continue;
        }
        const res = await this.chain.writeMarket(`settle market ${rec.market}`, admin, (c) => c.settle({ market: BigInt(rec.market) }));
        rec.status = MARKET_STATUS[res.result.tag];
        rec.outcome = String(out.value);
        rec.tx.settle = res.hash;
        this.save();
        log(`settle: market ${rec.market} "${rec.label}" outcome ${fmtValue(BigInt(out.value))} -> ${res.result.tag}, staked ${fmtUsdc(BigInt(m.staked))}, tx ${res.hash}`);
      } catch (e) {
        log(`settle: market ${rec.market} failed: ${short(e)}`);
      }
    }
  }

  // ----- pay on arrival -----

  /** Deals not known to be released, by id. A deal's terms never change, so each is read from chain once. */
  private readonly deals = new Map<number, Deal>();
  private nextDeal?: number;

  /**
   * Releases every pay-on-arrival deal in testnet USDC on our oracle whose outcome is final, or whose refund
   * time has come without one. Anyone may release; the keeper does it so no one has to. Deals in another
   * token or on another oracle are left to the people who made them.
   */
  async release() {
    if (!this.chain.dep.arrivalEscrow) return;
    this.nextDeal ??= this.state.escrowFrom ?? 0;
    for (;; this.nextDeal++) {
      const id: number = this.nextDeal;
      try {
        const d = await this.chain.readEscrow(`deal ${id}`, (c) => c.deal({ id: BigInt(id) }));
        if (!d.released && d.oracle === this.chain.dep.eventOracle && d.token === this.chain.dep.usdc) this.deals.set(id, d);
      } catch (e) {
        if (!(e instanceof ContractError && e.code === 2)) log(`release: deal ${id} unreadable: ${short(e)}`);
        break; // code 2: no such deal yet
      }
    }

    const admin = keypair('admin');
    // Many deals can wait on one train: ask the oracle once per event.
    const outcomes = new Map<string, { value: bigint } | undefined>();
    for (const [id, d] of [...this.deals]) {
      try {
        const key = Buffer.from(d.event).toString('hex');
        if (!outcomes.has(key)) outcomes.set(key, (await this.chain.readOracle('outcome', (o) => o.outcome({ event: d.event }))) ?? undefined);
        const out = outcomes.get(key);
        if (!out && Date.now() / 1000 < Number(d.refund_at)) continue;
        if ((await this.chain.readEscrow(`deal ${id}`, (c) => c.deal({ id: BigInt(id) }))).released) {
          this.deals.delete(id);
          continue;
        }
        const res = await this.chain.writeEscrow(`release deal ${id}`, admin, (c) => c.release({ id: BigInt(id) }));
        this.deals.delete(id);
        const to = String(res.result);
        log(`release: deal ${id} ${out ? `outcome ${fmtValue(BigInt(out.value))}` : 'had no outcome by its refund time'}, paid ${fmtUsdc(d.amount)} USDC to ${to === d.recipient ? 'the recipient' : 'the sender (refund)'} ${to.slice(0, 8)}, tx ${res.hash}`);
      } catch (e) {
        log(`release: deal ${id} failed: ${short(e)}`);
      }
    }
    // A restart reads again from the oldest deal still waiting.
    const from = Math.min(this.nextDeal, ...this.deals.keys());
    if (from !== this.state.escrowFrom) {
      this.state.escrowFrom = from;
      this.save();
    }
  }

  // ----- back (for demos) -----

  async back(market: number, side: 'late' | 'on-time', stake: bigint, identity = 'treasury') {
    const kp = keypair('backer', process.env.BACKER_SECRET ? undefined : identity);
    const who = kp.publicKey();
    const res = await this.chain.writeMarket(`back market ${market}`, kp, (c) =>
      c.back({ who, market: BigInt(market), side: side === 'late' ? { tag: 'Late', values: undefined } : { tag: 'OnTime', values: undefined }, stake }),
    );
    const rec = this.state.markets[String(market)];
    if (rec) {
      (rec.tx.backs ??= []).push({ hash: res.hash!, who, side, stake: String(stake) });
      this.save();
    }
    log(`back: market ${market} ${side} ${fmtUsdc(stake)} USDC from ${who.slice(0, 8)}, pays ${fmtUsdc(BigInt(res.result))} if it wins, tx ${res.hash}`);
    return res;
  }

  // ----- tick and loop -----

  async tick(max = OPEN_DEFAULTS.max, later = OPEN_DEFAULTS.later) {
    for (const [name, step] of [
      ['close', () => this.closeEarly()],
      ['open', () => this.open(max)],
      ['report a', () => this.report('a')],
      ['report b', () => this.report('b')],
      ['settle', () => this.settle()],
      ['release', () => this.release()],
      // Last, so a slow or failing search holds up nothing above.
      ['open later', () => this.openLater(later)],
    ] as const) {
      try {
        await step();
      } catch (e) {
        log(`${name}: ${short(e)}`);
      }
    }
  }

  async loop(max = OPEN_DEFAULTS.max, intervalSec = 60, later = OPEN_DEFAULTS.later) {
    log(`loop: every ${intervalSec}s, keeping up to ${max} markets taking stakes and ${later} more on later trains; pid ${process.pid}`);
    // SIGTERM or SIGINT stops after the tick in progress, never in the middle of a send.
    let stopping = false;
    let ticking = false;
    const stop = (sig: string) => {
      log(`loop: ${sig}, ${ticking ? 'stopping after this tick' : 'stopping'}`);
      stopping = true;
      if (!ticking) process.exit(0);
    };
    process.on('SIGTERM', () => stop('SIGTERM'));
    process.on('SIGINT', () => stop('SIGINT'));
    while (!stopping) {
      const t0 = Date.now();
      ticking = true;
      await this.tick(max, later);
      ticking = false;
      if (stopping) break;
      await sleep(Math.max(1000, intervalSec * 1000 - (Date.now() - t0)));
    }
    await this.close();
    log('loop: stopped');
  }

  // ----- stats -----

  /**
   * Totals for the current market contract, from chain only. Markets and events are read as contract
   * storage, 200 at a time. One the ledger read does not return is asked of the contract instead, which
   * answers or throws, so no market is ever left out of the count.
   */
  async stats(): Promise<Stats> {
    const { market, eventOracle } = this.chain.dep;
    const n = Number(await this.chain.readMarket('market_count', (c) => c.market_count()));
    const tolerance = BigInt((await this.chain.readOracle('config', (o) => o.config())).tolerance);
    const ids = Array.from({ length: n }, (_, i) => i);
    log(`reading ${n} markets and the oracle event behind each, ${BATCH} at a time`);

    const marketSpec = this.chain.market().spec;
    const stored = await readEntries(this.chain.server, ids.map((i) => storageKey(market, 'Market', u64Key(i))), progress('markets', n));
    const markets: StatsMarket[] = [];
    for (const i of ids) {
      const v = stored[i];
      const m = v ? decodeAs<Market>(marketSpec, 'Market', v) : await this.chain.readMarket(`market ${i}`, (c) => c.market({ market: BigInt(i) }));
      markets.push({ event: m.event, status: m.status, staked: BigInt(m.staked), outcome: m.outcome });
    }

    const oracleSpec = this.chain.oracle().spec;
    const hexes = [...new Set(markets.map((m) => Buffer.from(m.event).toString('hex')))];
    const keys = hexes.map((h) => storageKey(eventOracle, 'Event', bytesKey(Buffer.from(h, 'hex'))));
    const found = await readEntries(this.chain.server, keys, progress('oracle events', hexes.length));
    const events = new Map<string, StatsEvent>();
    for (const [i, h] of hexes.entries()) {
      const v = found[i];
      const ev = v ? decodeAs<OracleEvent>(oracleSpec, 'Event', v) : await this.chain.readOracle('event', (o) => o.event({ event: Buffer.from(h, 'hex') }));
      events.set(h, { status: ev.status, refusals: Number(ev.refusals), reads: readsOf(ev.reads).map(([k, r]) => [k, { value: BigInt(r.value), observed_at: BigInt(r.observed_at) }]) });
    }
    return aggregateStats({ market, oracle: eventOracle, tolerance, markets, events });
  }

  status() {
    const rows = Object.values(this.state.markets).sort((a, b) => a.market - b.market);
    for (const m of rows) {
      const reps = m.tx.reports.map((r) => `${r.by}:${r.result}`).join(' ');
      process.stdout.write(`${String(m.market).padStart(3)} ${m.status.padEnd(15)} ${m.label.padEnd(52)} ${m.rid} ${m.outcome ? fmtValue(BigInt(m.outcome)) : ''} ${reps}\n`);
    }
    if (!rows.length) process.stdout.write('no train markets recorded\n');
  }
}

export function describePlan(p: ListingPlan): string {
  const seed = p.seed.seed
    ? `seed ${p.route} with ${p.seed.late} late of ${p.seed.total} from ORR ${p.prior.operator} (${(p.prior.lateShare * 100).toFixed(1)}% 5+ min late, matched by ${p.prior.by})`
    : `not seed ${p.route}: ${p.seed.reason}`;
  return `${seed}, then list "${p.label}" ${p.trainid} ${p.operator} at late ${fmtPrice(p.priceLateBps)}, on time ${fmtPrice(p.priceOnTimeBps)}`;
}

function shuffle<T>(xs: T[]): T[] {
  const a = xs.slice();
  for (let i = a.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1));
    [a[i], a[j]] = [a[j], a[i]];
  }
  return a;
}
