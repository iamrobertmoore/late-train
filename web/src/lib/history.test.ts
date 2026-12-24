import { describe, expect, it } from "vitest";
import { decodeHistory, encodeHistory, liveIds, mergeRecord, type History } from "./history";
import { VOID, type MarketRecord, type OracleRecord } from "./model";
import { aggregateRecord, type RecordMarket } from "./record";

const T0 = 1797871680;
const contracts = { v2: "CMARKET", v1: "COLD", oracle: "CORACLE" };
const ev = (n: number) => n.toString(16).padStart(64, "0");

/** 40 markets of every kind, the way they arrive in a day. */
function day() {
  const markets: RecordMarket[] = [];
  const events = new Map<string, OracleRecord>();
  for (let id = 0; id < 40; id++) {
    const kind = id % 5;
    const outcome = kind === 0 ? BigInt(300 + id) : kind === 3 ? VOID : kind === 4 ? undefined : BigInt(id - 20);
    const status: MarketRecord["status"] = id >= 36 ? "Open" : kind === 0 ? "SettledLate" : kind >= 3 ? "Void" : "SettledOnTime";
    const staked = id % 3 === 0 ? 1_000_000n : 0n;
    const market: MarketRecord = { id, event: ev(id + 1), route: "LIV-LDS", label: "16:48 Leeds from Liverpool Lime Street", closesAt: T0 + id * 60, lateAfter: 300, priceLate: 2380n, priceOn: 8110n, staked, paysIfLate: staked * 4n, paysIfOn: 0n, positions: [], status, ...(status !== "Open" && outcome !== undefined ? { outcome } : {}) };
    markets.push({ contract: "v2", market });
    const value = outcome ?? 0n;
    events.set(ev(id + 1), { subject: "", notBefore: 0, disputeWindow: 0, status: status === "Open" || kind === 4 ? "Open" : "Final", reads: [{ reporter: "A", value, observedAt: T0 }, { reporter: "B", value: value === VOID ? VOID : value + BigInt(id), observedAt: T0 }], value, decidedAt: T0, refusals: id % 7 === 0 ? 2 : 0 });
  }
  return { markets, events };
}

const count = (markets: RecordMarket[], events: Map<string, OracleRecord>) => aggregateRecord({ markets, events, deals: [], settleTx: new Map(), tolerance: 60 });

/** The count made when the first `n` markets had been listed and `late` of them had not settled yet. */
function historyAt(n: number, late: number[]): History {
  const { markets, events } = day();
  const done = markets.slice(0, n).filter((r) => !late.includes(r.market.id) && r.market.status !== "Open");
  return { version: 1, contracts, asOf: T0, ledger: 100, upTo: { v2: n, v1: 0 }, pending: late.map((i) => `v2:${i}`), summary: count(done, events) };
}

describe("the daily count", () => {
  it("plus what settled since equals a full recount, wherever the line falls", () => {
    const { markets, events } = day();
    const full = count(markets, events);
    for (const [n, waiting] of [[0, []], [1, []], [20, [3, 17]], [36, [30, 35]]] as [number, number[]][]) {
      const h = historyAt(n, waiting);
      const ids = liveIds(h, "v2", 40);
      const merged = mergeRecord(h, count(markets.filter((r) => ids.includes(r.market.id)), events));
      expect(merged).toEqual(full);
    }
  });

  it("leaves only new and unsettled markets to the chain", () => {
    expect(liveIds(historyAt(36, [30, 35]), "v2", 40)).toEqual([30, 35, 36, 37, 38, 39]);
    expect(liveIds(undefined, "v2", 3)).toEqual([0, 1, 2]);
    expect(liveIds(historyAt(36, []), "v2", 10)).toEqual([]);
  });

  it("survives being written down, amounts included", () => {
    const h = historyAt(20, [3]);
    expect(decodeHistory(encodeHistory(h), contracts)).toEqual(h);
  });

  it("is ignored when it is for other contracts, another version or not JSON", () => {
    const h = historyAt(20, []);
    expect(decodeHistory(encodeHistory(h), { ...contracts, v2: "COTHER" })).toBeUndefined();
    expect(decodeHistory(encodeHistory({ ...h, version: 2 as 1 }), contracts)).toBeUndefined();
    expect(decodeHistory("<!doctype html>", contracts)).toBeUndefined();
  });
});
