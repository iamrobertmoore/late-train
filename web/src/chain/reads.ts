/** Read-only calls to the market and oracle contracts. Each is a simulation: no wallet, no fee. */
import { Client as MarketClient, type Market } from "market-client";
import { Client as OracleClient, type Event as OracleEvent } from "event-oracle-client";
import { Account, Address, BASE_FEE, Contract, TransactionBuilder, rpc, scValToNative } from "@stellar/stellar-sdk";
import { CONTRACTS, TESTNET } from "../config";
import type { MarketRecord, OracleRecord, OracleStatus, PositionRecord } from "../lib/model";
import type { OracleConfig } from "../lib/oracle";

export const market = new MarketClient({ contractId: CONTRACTS.market, ...TESTNET });
export const oracle = new OracleClient({ contractId: CONTRACTS.oracle, ...TESTNET });

type Bytes = Market["event"];

function hex(b: Uint8Array): string {
  return Array.from(b, (x) => x.toString(16).padStart(2, "0")).join("");
}

export function toMarketRecord(id: number, m: Market): MarketRecord {
  const positions: PositionRecord[] = m.positions.map((p) => ({
    who: p.who,
    side: p.side.tag === "Late" ? "late" : "ontime",
    stake: p.stake,
    payout: p.payout,
  }));
  return {
    id,
    event: hex(m.event),
    route: m.route,
    label: m.label,
    closesAt: Number(m.closes_at),
    lateAfter: Number(m.late_after),
    priceLate: m.price_late_bps,
    priceOn: m.price_on_bps,
    staked: m.staked,
    paysIfLate: m.pays_if_late,
    paysIfOn: m.pays_if_on,
    positions,
    status: m.status.tag,
    outcome: m.outcome ?? undefined,
  };
}

/** The generated type says Map, but the SDK hands back an array of [key, value] pairs. */
function entries<K, V>(m: Map<K, V> | Array<[K, V]>): Array<[K, V]> {
  return m instanceof Map ? [...m.entries()] : m;
}

export function toOracleRecord(e: OracleEvent): OracleRecord {
  return {
    subject: e.subject,
    notBefore: Number(e.not_before),
    disputeWindow: Number(e.dispute_window),
    status: e.status.tag as OracleStatus,
    reads: entries(e.reads as Map<string, { value: bigint; observed_at: bigint }>).map(([reporter, r]) => ({
      reporter,
      value: r.value,
      observedAt: Number(r.observed_at),
    })),
    value: e.value,
    decidedAt: Number(e.decided_at),
    refusals: e.refusals,
  };
}

export async function marketCount(): Promise<number> {
  return Number((await market.market_count()).result);
}

/** One market, plus the raw event id for asking the oracle about it. */
export async function readMarket(id: number): Promise<{ record: MarketRecord; event: Bytes }> {
  const m = (await market.market({ market: BigInt(id) })).result;
  return { record: toMarketRecord(id, m), event: m.event };
}

export async function readOracleEvent(event: Bytes): Promise<OracleRecord> {
  return toOracleRecord((await oracle.event({ event })).result);
}

export async function readOracleConfig(): Promise<OracleConfig> {
  const c = (await oracle.config()).result;
  return { maxAge: Number(c.max_age), tolerance: Number(c.tolerance) };
}

export interface PoolState {
  value: bigint;
  reserved: bigint;
  totalShares: bigint;
  capBps: bigint;
  marginBps: bigint;
  minStake: bigint;
}

export async function readPool(): Promise<PoolState> {
  const [value, reserved, totalShares, params] = await Promise.all([
    market.pool_value(),
    market.reserved(),
    market.total_shares(),
    market.params(),
  ]);
  return {
    value: value.result,
    reserved: reserved.result,
    totalShares: totalShares.result,
    capBps: params.result.cap_bps,
    marginBps: params.result.margin_bps,
    minStake: params.result.min_stake,
  };
}

export async function readShares(who: string): Promise<bigint> {
  return (await market.shares({ who })).result;
}

const rpcServer = new rpc.Server(TESTNET.rpcUrl);
/** The all-zero account: a simulation source that needs no ledger entry. */
const NULL_ACCOUNT = "GAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAWHF";

/** Any address's testnet USDC, in token units, read from the USDC contract (works for G and C addresses). */
export async function readUsdc(who: string): Promise<bigint> {
  const tx = new TransactionBuilder(new Account(NULL_ACCOUNT, "0"), { fee: BASE_FEE, networkPassphrase: TESTNET.networkPassphrase })
    .addOperation(new Contract(CONTRACTS.usdc).call("balance", new Address(who).toScVal()))
    .setTimeout(30)
    .build();
  const sim = await rpcServer.simulateTransaction(tx);
  if (rpc.Api.isSimulationError(sim) || !sim.result) throw new Error("Could not read the USDC balance.");
  return BigInt(scValToNative(sim.result.retval) as bigint);
}

/** Runs `fn` over `items` with at most `limit` calls in flight. */
export async function mapLimit<T, R>(items: T[], limit: number, fn: (t: T) => Promise<R>): Promise<R[]> {
  const out: R[] = new Array(items.length);
  let next = 0;
  async function worker() {
    while (next < items.length) {
      const i = next++;
      out[i] = await fn(items[i]!);
    }
  }
  await Promise.all(Array.from({ length: Math.min(limit, items.length) }, worker));
  return out;
}
