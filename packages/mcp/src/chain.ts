// The narrow view of the chain the tools need. `createChain` wires it to the generated
// contract clients; tests pass a fake.
import { BASE_FEE, Contract, Keypair, TransactionBuilder, nativeToScVal, rpc, scValToNative, xdr } from "@stellar/stellar-sdk";
import { basicNodeSigner } from "@stellar/stellar-sdk/contract";
import { Client as MarketClient, type Market, type Params, type Stats } from "market-client";
import { Client as OracleClient, type Event as OracleEvent, type Config as OracleConfig } from "event-oracle-client";
import type { Config } from "./config.js";

export type { Market, Params, Stats, OracleEvent, OracleConfig };

export interface Refusal {
  ledger: number;
  at: string;
  tx: string;
  reporter: string;
  reason: string;
}

export interface BackResult {
  hash: string;
  payout: bigint;
}

export interface Chain {
  marketCount(): Promise<bigint>;
  market(id: bigint): Promise<Market>;
  quote(route: string): Promise<readonly [bigint, bigint]>;
  route(route: string): Promise<Stats>;
  params(): Promise<Params>;
  poolValue(): Promise<bigint>;
  reserved(): Promise<bigint>;
  totalShares(): Promise<bigint>;
  shares(who: string): Promise<bigint>;
  usdcBalance(who: string): Promise<bigint>;
  oracleEvent(id: Buffer): Promise<OracleEvent | null>;
  oracleStatus(id: Buffer): Promise<string | null>;
  oracleOutcome(id: Buffer): Promise<{ value: bigint; timestamp: bigint } | null>;
  oracleConfig(): Promise<OracleConfig>;
  /** Refusals recorded as events, as far back as the RPC keeps them (about a week). */
  refusals(id: Buffer, since: number): Promise<Refusal[] | null>;
  /** Simulates `back` from `who` and returns what it would pay. */
  simulateBack(who: string, market: bigint, side: "Late" | "OnTime", stake: bigint): Promise<bigint>;
  /** Signs and sends `back`. The secret is used here and nowhere else. */
  back(secret: string, market: bigint, side: "Late" | "OnTime", stake: bigint): Promise<BackResult>;
}

// A simulation needs a source account that exists. Reads use the market contract's
// admin, which always does; no signature is ever made with it.
const READ_SOURCE = "GA4JS4B2H6U4YUKZTBWASVI3MQC3DJQT5RKUMYFLP47TCRPIXQZAGMBW";

/** Ledger sequence inside an RPC events cursor ("<toid>-<index>", ledger in the high 32 bits). */
export function cursorLedger(cursor: string): number {
  try {
    return Number(BigInt(cursor.split("-")[0]) >> 32n);
  } catch {
    return Number.MAX_SAFE_INTEGER;
  }
}

/** Generated clients hand back a Result `Err` instead of throwing for contract errors. */
function unwrap<T>(r: T): T | null {
  const e = r as { isErr?: () => boolean };
  return e && typeof e.isErr === "function" && e.isErr() ? null : r;
}

function isMissing(e: unknown): boolean {
  const s = String((e as Error)?.message ?? e);
  return s.includes("Error(Contract, #3)") || s.includes("UnknownEvent");
}

export function createChain(cfg: Config): Chain {
  const base = { rpcUrl: cfg.rpcUrl, networkPassphrase: cfg.networkPassphrase, publicKey: READ_SOURCE };
  const market = new MarketClient({ ...base, contractId: cfg.marketId });
  const oracle = new OracleClient({ ...base, contractId: cfg.oracleId });
  const server = new rpc.Server(cfg.rpcUrl);

  return {
    marketCount: async () => (await market.market_count()).result,
    market: async (id) => (await market.market({ market: id })).result,
    quote: async (route) => (await market.quote({ route })).result,
    route: async (route) => (await market.route({ route })).result,
    params: async () => (await market.params()).result,
    poolValue: async () => (await market.pool_value()).result,
    reserved: async () => (await market.reserved()).result,
    totalShares: async () => (await market.total_shares()).result,
    shares: async (who) => (await market.shares({ who })).result,

    async usdcBalance(who) {
      const src = await server.getAccount(READ_SOURCE);
      const tx = new TransactionBuilder(src, { fee: BASE_FEE, networkPassphrase: cfg.networkPassphrase })
        .addOperation(new Contract(cfg.usdcId).call("balance", nativeToScVal(who, { type: "address" })))
        .setTimeout(30)
        .build();
      const sim = await server.simulateTransaction(tx);
      if (!rpc.Api.isSimulationSuccess(sim) || !sim.result) throw new Error("balance simulation failed");
      return BigInt(scValToNative(sim.result.retval));
    },

    async oracleEvent(id) {
      try {
        return unwrap((await oracle.event({ event: id })).result);
      } catch (e) {
        if (isMissing(e)) return null;
        throw e;
      }
    },
    async oracleStatus(id) {
      try {
        return unwrap((await oracle.status({ event: id })).result)?.tag ?? null;
      } catch (e) {
        if (isMissing(e)) return null;
        throw e;
      }
    },
    async oracleOutcome(id) {
      const r = (await oracle.outcome({ event: id })).result;
      return r ? { value: r.value, timestamp: r.timestamp } : null;
    },
    oracleConfig: async () => (await oracle.config()).result,

    async refusals(id, since) {
      try {
        const [latest, health] = await Promise.all([server.getLatestLedger(), server.getHealth()]);
        const closeTime = Number((latest as { closeTime?: string }).closeTime ?? Math.floor(Date.now() / 1000));
        // About five seconds a ledger; start an hour early to be safe.
        const back = Math.ceil(Math.max(0, closeTime - since) / 5) + 720;
        const startLedger = Math.max(health.oldestLedger, latest.sequence - back);
        const filters = [{ type: "contract" as const, contractIds: [cfg.oracleId], topics: [[xdr.ScVal.scvSymbol("refused").toXDR("base64"), nativeToScVal(id).toXDR("base64")]] }];
        const out: Refusal[] = [];
        let cursor: string | undefined;
        // The RPC scans a bounded ledger range per call and hands back a cursor.
        for (let page = 0; page < 20; page++) {
          const res = cursor ? await server.getEvents({ filters, cursor, limit: 100 }) : await server.getEvents({ filters, startLedger, limit: 100 });
          for (const ev of res.events) {
            const data = scValToNative(ev.value) as { reporter?: string; result?: unknown };
            const reason = Array.isArray(data.result) ? String(data.result[0]) : String(data.result);
            out.push({ ledger: ev.ledger, at: ev.ledgerClosedAt, tx: ev.txHash, reporter: String(data.reporter), reason });
          }
          cursor = res.cursor;
          if (!cursor || cursorLedger(cursor) >= res.latestLedger) break;
        }
        return out;
      } catch {
        return null;
      }
    },

    async simulateBack(who, id, side, stake) {
      const c = new MarketClient({ ...base, publicKey: who, contractId: cfg.marketId });
      const tx = await c.back({ who, market: id, side: { tag: side, values: undefined }, stake });
      return tx.result;
    },

    async back(secret, id, side, stake) {
      const kp = Keypair.fromSecret(secret);
      const who = kp.publicKey();
      const signer = basicNodeSigner(kp, cfg.networkPassphrase);
      const c = new MarketClient({
        rpcUrl: cfg.rpcUrl,
        networkPassphrase: cfg.networkPassphrase,
        contractId: cfg.marketId,
        publicKey: who,
        signTransaction: signer.signTransaction,
        signAuthEntry: signer.signAuthEntry,
      });
      const tx = await c.back({ who, market: id, side: { tag: side, values: undefined }, stake });
      const sent = await tx.signAndSend();
      const hash = sent.sendTransactionResponse?.hash ?? "";
      return { hash, payout: sent.result };
    },
  };
}
