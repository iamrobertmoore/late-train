// What each MCP tool does, as plain functions over a `Chain`. The server in server.ts
// only adds schemas and wraps the results.
import { Keypair } from "@stellar/stellar-sdk";
import type { Chain, Market } from "./chain.js";
import { isTestnet, type Config } from "./config.js";
import { describeDelay, eventIdOf, hex, iso, parseEventId, parseUsdc, price, usdc } from "./format.js";

export type Side = "late" | "on_time";

export function summarise(id: bigint, m: Market, now: number) {
  const status = m.status.tag;
  const open = status === "Open" && Number(m.closes_at) > now;
  return {
    id: Number(id),
    label: m.label,
    route: m.route,
    status: status === "Open" && !open ? "Closed" : status,
    open_for_backing: open,
    closes_at: iso(m.closes_at),
    late_means_seconds: Number(m.late_after),
    price_late: price(m.price_late_bps),
    price_on_time: price(m.price_on_bps),
    pays_per_usdc_late: m.price_late_bps > 0n ? usdc((10_000n * 10_000_000n) / m.price_late_bps) : null,
    pays_per_usdc_on_time: m.price_on_bps > 0n ? usdc((10_000n * 10_000_000n) / m.price_on_bps) : null,
    staked_usdc: usdc(m.staked),
    positions: m.positions.length,
    event_id: hex(m.event),
    outcome: m.outcome === undefined || m.outcome === null ? null : describeDelay(m.outcome),
  };
}

export async function listMarkets(chain: Chain, opts: { limit?: number; open_only?: boolean } = {}, now = Date.now() / 1000) {
  const limit = Math.min(Math.max(opts.limit ?? 20, 1), 100);
  const count = await chain.marketCount();
  const out: ReturnType<typeof summarise>[] = [];
  for (let i = count - 1n; i >= 0n && out.length < limit; i--) {
    const s = summarise(i, await chain.market(i), now);
    if (opts.open_only && !s.open_for_backing) continue;
    out.push(s);
  }
  return { market_count: Number(count), shown: out.length, markets: out };
}

/** Whether the fresh reads agree, as the oracle would judge them right now. */
export function agreement(reads: { value: bigint; observed_at: bigint }[], tolerance: bigint, maxAge: bigint, now: bigint) {
  const fresh = reads.filter((r) => now - r.observed_at <= maxAge);
  if (reads.length === 0) return { fresh_reads: 0, agree: null, spread_seconds: null, note: "no reads in yet" };
  const values = fresh.map((r) => r.value);
  if (values.length === 0) return { fresh_reads: 0, agree: null, spread_seconds: null, note: "every read has gone stale" };
  const spread = values.reduce((a, b) => (a > b ? a : b)) - values.reduce((a, b) => (a < b ? a : b));
  return {
    fresh_reads: values.length,
    agree: spread <= tolerance,
    spread_seconds: Number(spread),
    note: spread <= tolerance ? `within ${tolerance} s tolerance` : `${spread} s apart, over the ${tolerance} s tolerance`,
  };
}

type ReadT = { value: bigint; observed_at: bigint };

/** Contract maps arrive as [key, value] pairs at run time, though the bindings type them as Map. */
export function entries(m: unknown): [string, ReadT][] {
  if (m instanceof Map) return [...m.entries()] as [string, ReadT][];
  if (Array.isArray(m)) return m as [string, ReadT][];
  return Object.entries((m ?? {}) as Record<string, ReadT>);
}

export async function marketDetail(chain: Chain, id: number, now = Date.now() / 1000) {
  const m = await chain.market(BigInt(id));
  const [ev, status, outcome, cfg] = await Promise.all([
    chain.oracleEvent(m.event),
    chain.oracleStatus(m.event),
    chain.oracleOutcome(m.event),
    chain.oracleConfig(),
  ]);
  const refusals = ev && ev.refusals > 0 ? await chain.refusals(m.event, Number(ev.not_before)) : [];
  const reads = ev ? entries(ev.reads).map(([reporter, r]) => ({ reporter, value: r.value, observed_at: r.observed_at })) : [];
  return {
    market: summarise(BigInt(id), m, now),
    oracle: ev
      ? {
          subject: ev.subject,
          status,
          not_before: iso(ev.not_before),
          dispute_window_seconds: Number(ev.dispute_window),
          reads: reads.map((r) => ({ reporter: r.reporter, ...describeDelay(r.value), observed_at: iso(r.observed_at) })),
          agreement:
            status === "Open"
              ? agreement(reads, cfg.tolerance, cfg.max_age, BigInt(Math.floor(now)))
              : { decided: true, value: describeDelay(ev.value), decided_at: iso(ev.decided_at) },
          refusals_count: ev.refusals,
          refusals_recent: refusals ?? "event history unavailable from this RPC",
          final_outcome: outcome ? { ...describeDelay(outcome.value), final_at: iso(outcome.timestamp) } : null,
          rules: { reporters_needed: "all", max_read_age_seconds: Number(cfg.max_age), tolerance_seconds: Number(cfg.tolerance) },
        }
      : null,
  };
}

export async function pool(chain: Chain, who?: string) {
  const [value, reserved, total, params] = await Promise.all([chain.poolValue(), chain.reserved(), chain.totalShares(), chain.params()]);
  const out: Record<string, unknown> = {
    value_usdc: usdc(value),
    reserved_usdc: usdc(reserved),
    held_usdc: usdc(value + reserved),
    total_shares: total.toString(),
    usdc_per_share: total > 0n ? Number(value) / Number(total) : null,
    margin: Number(params.margin_bps) / 10_000,
    max_loss_per_market: Number(params.cap_bps) / 10_000,
    min_stake_usdc: usdc(params.min_stake),
    max_positions_per_market: params.max_positions,
  };
  if (who) {
    const s = await chain.shares(who);
    out.account = { address: who, shares: s.toString(), worth_usdc: total > 0n ? usdc((s * value) / total) : "0" };
  }
  return out;
}

export async function oracleOutcome(chain: Chain, input: { subject?: string; event_id?: string }) {
  if (!input.subject && !input.event_id) throw new Error("give a subject (for example gb-rail:arr:<rid>:<CRS>) or an event_id");
  const id = input.subject ? eventIdOf(input.subject) : parseEventId(input.event_id!);
  const [ev, status, outcome] = await Promise.all([chain.oracleEvent(id), chain.oracleStatus(id), chain.oracleOutcome(id)]);
  if (!ev) return { event_id: hex(id), subject: input.subject ?? null, known: false, final: false, note: "the oracle has no event with this id" };
  return {
    event_id: hex(id),
    subject: ev.subject,
    known: true,
    status,
    final: outcome !== null,
    refusals_count: ev.refusals,
    outcome: outcome ? { ...describeDelay(outcome.value), final_at: iso(outcome.timestamp) } : null,
    late_5_min_or_more: outcome ? (describeDelay(outcome.value).cancelled ? null : outcome.value >= 300n) : null,
  };
}

export async function quote(chain: Chain, route: string) {
  const [[late, on], st] = await Promise.all([chain.quote(route), chain.route(route)]);
  return {
    route,
    record: { late: st.late, total: st.total },
    price_late: price(late),
    price_on_time: price(on),
    pays_per_usdc_late: usdc((10_000n * 10_000_000n) / late),
    pays_per_usdc_on_time: usdc((10_000n * 10_000_000n) / on),
    note: "Prices a new market on this route would list at. Each market's price is fixed when it is listed.",
  };
}

export interface BackInput {
  market: number;
  side: Side;
  stake_usdc: string | number;
  dry_run?: boolean;
}

/** Validates everything that can be checked before any signature is made. */
export function checkBack(cfg: Config, secret: string | undefined, input: BackInput): { who: string; stake: bigint; side: "Late" | "OnTime" } {
  if (!isTestnet(cfg)) throw new Error("back runs on Stellar testnet only; this server is configured for another network");
  if (!secret) throw new Error("back needs LATE_TRAIN_SECRET (a testnet secret key) in the server's environment");
  let who: string;
  try {
    who = Keypair.fromSecret(secret).publicKey();
  } catch {
    throw new Error("LATE_TRAIN_SECRET is not a valid Stellar secret key");
  }
  const stake = parseUsdc(input.stake_usdc);
  if (stake <= 0n) throw new Error("stake must be more than 0");
  if (stake > cfg.maxStake) throw new Error(`stake is capped at ${usdc(cfg.maxStake)} USDC per call`);
  if (!Number.isInteger(input.market) || input.market < 0) throw new Error("market must be a market id from list_markets");
  const side = input.side === "late" ? "Late" : input.side === "on_time" ? "OnTime" : null;
  if (!side) throw new Error('side must be "late" or "on_time"');
  return { who, stake, side };
}

export async function back(chain: Chain, cfg: Config, secret: string | undefined, input: BackInput, now = Date.now() / 1000) {
  const { who, stake, side } = checkBack(cfg, secret, input);
  const m = await chain.market(BigInt(input.market));
  const s = summarise(BigInt(input.market), m, now);
  if (!s.open_for_backing) throw new Error(`market ${input.market} is not open for backing (${s.status})`);
  const params = await chain.params();
  if (stake < params.min_stake) throw new Error(`stake is below the market's minimum of ${usdc(params.min_stake)} USDC`);
  const balance = await chain.usdcBalance(who);
  if (balance < stake) throw new Error(`${who} holds ${usdc(balance)} USDC, less than the ${usdc(stake)} stake`);
  const payout = await chain.simulateBack(who, BigInt(input.market), side, stake);
  const plan = {
    market: s.id,
    label: s.label,
    side: input.side,
    stake_usdc: usdc(stake),
    price: side === "Late" ? s.price_late : s.price_on_time,
    pays_if_right_usdc: usdc(payout),
    from: who,
  };
  if (input.dry_run) return { dry_run: true, ...plan };
  const sent = await chain.back(secret!, BigInt(input.market), side, stake);
  return {
    dry_run: false,
    ...plan,
    pays_if_right_usdc: usdc(sent.payout),
    tx: sent.hash,
    explorer: `https://stellar.expert/explorer/testnet/tx/${sent.hash}`,
  };
}

/** Never let the secret reach a log or a tool result, even inside an error message. */
export function scrub(text: string, secret: string | undefined): string {
  return secret ? text.split(secret).join("[secret]") : text;
}
