// A Chain double for tests: an in-memory market contract and oracle.
import { Keypair } from "@stellar/stellar-sdk";
import type { Chain, Market, OracleEvent } from "./chain.js";
import { eventIdOf } from "./format.js";
import type { Config } from "./config.js";
import { DEFAULTS, STAKE_CAP, TESTNET_PASSPHRASE } from "./config.js";

export const NOW = 1_800_000_000;
// A fresh, unfunded key per run: nothing is ever sent with it.
export const ALICE_SECRET = Keypair.random().secret();

export const cfg: Config = { ...DEFAULTS, networkPassphrase: TESTNET_PASSPHRASE, maxStake: STAKE_CAP };

export function market(over: Partial<Market> = {}): Market {
  return {
    event: eventIdOf("gb-rail:arr:202612218840589:KGX"),
    route: "EDB-KGX",
    label: "14:04 Edinburgh to King's Cross",
    closes_at: BigInt(NOW + 600),
    late_after: 300n,
    price_late_bps: 3150n,
    price_on_bps: 7350n,
    staked: 0n,
    pays_if_late: 0n,
    pays_if_on: 0n,
    positions: [],
    status: { tag: "Open", values: undefined },
    outcome: undefined,
    ...over,
  } as Market;
}

export function oracleEvent(over: Partial<OracleEvent> = {}): OracleEvent {
  return {
    subject: "gb-rail:arr:202612218840589:KGX",
    not_before: BigInt(NOW - 3600),
    dispute_window: 0n,
    status: { tag: "Open", values: undefined },
    reads: [] as unknown as OracleEvent["reads"],
    value: 0n,
    decided_at: 0n,
    refusals: 0,
    ...over,
  } as OracleEvent;
}

export interface Fake extends Chain {
  calls: string[];
  markets: Market[];
  events: Map<string, OracleEvent>;
  outcomes: Map<string, { value: bigint; timestamp: bigint }>;
  balance: bigint;
}

export function fakeChain(): Fake {
  const f: Fake = {
    calls: [],
    markets: [market()],
    events: new Map([[eventIdOf("gb-rail:arr:202612218840589:KGX").toString("hex"), oracleEvent()]]),
    outcomes: new Map(),
    balance: 50_000_000n,
    marketCount: async () => BigInt(f.markets.length),
    market: async (id) => {
      const m = f.markets[Number(id)];
      if (!m) throw new Error("Error(Contract, #2)");
      return m;
    },
    quote: async () => [3150n, 7350n] as const,
    route: async () => ({ late: 4, total: 18 }),
    params: async () => ({ margin_bps: 500n, cap_bps: 1000n, min_stake: 1_000_000n, max_positions: 50 }),
    poolValue: async () => 90_952_381n,
    reserved: async () => 19_047_619n,
    totalShares: async () => 100_000_000n,
    shares: async () => 50_000_000n,
    usdcBalance: async () => f.balance,
    oracleEvent: async (id) => f.events.get(id.toString("hex")) ?? null,
    oracleStatus: async (id) => f.events.get(id.toString("hex"))?.status.tag ?? null,
    oracleOutcome: async (id) => f.outcomes.get(id.toString("hex")) ?? null,
    oracleConfig: async () => ({ max_age: 180n, tolerance: 60n }),
    refusals: async () => [{ ledger: 1, at: "2026-12-21T15:24:17Z", tx: "ab", reporter: "GA", reason: "RefusedStale" }],
    simulateBack: async (_who, _m, side, stake) => {
      f.calls.push(`simulate:${side}:${stake}`);
      return (stake * 10_000n) / (side === "Late" ? 3150n : 7350n);
    },
    back: async (_secret, _m, side, stake) => {
      f.calls.push(`back:${side}:${stake}`);
      return { hash: "f00d", payout: (stake * 10_000n) / (side === "Late" ? 3150n : 7350n) };
    },
  };
  return f;
}
