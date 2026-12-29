import { describe, expect, it } from "vitest";
import type { DealRecord } from "./escrow";
import { VOID, type MarketRecord, type OracleRecord } from "./model";
import { aggregateRecord, dealStory, lastDeal, minSec, recordStrip, type RecordMarket } from "./record";

const A = "GABCR2J27XZRA7BBBSFIFKFWA56XBFL5BXTWHIGDFY3V4WM7WIWOK3A2";
const B = "GBPLC4UV4VLLKYB3DNLE5LX4SQCTZYA4KZTRUJGQUBL67CJDR7J3RWAI";
const T0 = 1797871680; // 16:48 UTC, 21 Dec 2026
const ev = (n: number) => n.toString(16).padStart(64, "0");

function market(id: number, over: Partial<MarketRecord> = {}): MarketRecord {
  return {
    id,
    event: ev(id + 1),
    route: "LIV-LDS",
    label: "16:48 Leeds from Liverpool Lime Street",
    closesAt: T0 - 120,
    lateAfter: 300,
    priceLate: 2380n,
    priceOn: 8110n,
    staked: 0n,
    paysIfLate: 0n,
    paysIfOn: 0n,
    positions: [],
    status: "SettledOnTime",
    outcome: -43n,
    ...over,
  };
}

function event(reads: [string, bigint][], over: Partial<OracleRecord> = {}): OracleRecord {
  return {
    subject: "gb-rail:arr:202612218901769:LDS",
    notBefore: T0 - 900,
    disputeWindow: 0,
    status: "Final",
    reads: reads.map(([reporter, value]) => ({ reporter, value, observedAt: T0 + 60 })),
    value: reads[0]?.[1] ?? 0n,
    decidedAt: T0 + 70,
    refusals: 0,
    ...over,
  };
}

function deal(id: number, event: string, over: Partial<DealRecord> = {}): DealRecord {
  return { id, sender: A, recipient: B, token: "CUSDC", amount: 1_000_000n, oracle: "CORACLE", event, maxDelay: 600, released: true, ...over };
}

function fixture() {
  const markets: RecordMarket[] = [
    // v1: a check market, a late train with a winning stake, the same train listed twice.
    { contract: "v1", market: market(0, { label: "Check market, not a real train", route: "check:LIV-MAN", status: "SettledLate", outcome: 365n, staked: 10_000_000n, paysIfLate: 19_047_619n }) },
    { contract: "v1", market: market(1, { label: "16:06 Preston from Barrow-in-Furness", route: "BIF-PRE", status: "SettledLate", outcome: 373n, staked: 1_000_000n, paysIfLate: 4_201_680n, paysIfOn: 0n }) },
    { contract: "v1", market: market(2, { event: ev(3), status: "SettledOnTime", outcome: 20n, staked: 700_000n }) },
    { contract: "v1", market: market(3, { event: ev(3), status: "SettledOnTime", outcome: 20n }) },
    // v2: on time with a losing stake, did not run, expired, still open.
    { contract: "v2", market: market(0, { event: ev(10), status: "SettledOnTime", outcome: -43n, staked: 2_000_000n, paysIfLate: 8_403_361n }) },
    { contract: "v2", market: market(1, { event: ev(11), status: "Void", outcome: VOID, staked: 500_000n, paysIfOn: 600_000n }) },
    { contract: "v2", market: market(2, { event: ev(12), status: "Void", outcome: undefined, staked: 1_000_000n }) },
    { contract: "v2", market: market(3, { event: ev(13), status: "Open", outcome: undefined, staked: 300_000n }) },
  ];
  const events = new Map<string, OracleRecord>([
    [ev(1), event([[A, 365n], [B, 365n]])],
    [ev(2), event([[A, 373n], [B, 401n]], { refusals: 2 })],
    [ev(3), event([[A, 20n], [B, 20n]])],
    [ev(10), event([[A, -43n], [B, -43n]], { refusals: 1 })],
    [ev(11), event([[A, VOID], [B, VOID]], { value: VOID })],
    [ev(12), event([[A, 900n]], { status: "Open", value: 0n })],
    [ev(13), event([], { status: "Open" })],
  ]);
  const deals = [deal(0, ev(10)), deal(1, ev(2), { maxDelay: 300 }), deal(2, ev(13), { released: false })];
  const settleTx = new Map([["v2:0", { hash: "aa".repeat(32), at: T0 + 80 }]]);
  return { markets, events, deals, settleTx, tolerance: 60 };
}

describe("the record across both market contracts", () => {
  it("counts each real train once, by outcome, and leaves check markets and open ones out", () => {
    const s = aggregateRecord(fixture());
    expect(s.listed).toBe(8);
    expect(s.checks).toBe(1);
    expect(s.open).toBe(1);
    expect(s.trains).toBe(5);
    expect({ late: s.late, onTime: s.onTime, void: s.void, expired: s.expired }).toEqual({ late: 1, onTime: 2, void: 1, expired: 1 });
    expect(s.byContract).toEqual({ v1: 2, v2: 3 });
    // The train listed twice on v1 appears once, as its later listing.
    expect(s.rows.filter((r) => r.contract === "v1").map((r) => r.id).sort()).toEqual([1, 3]);
  });

  it("adds up what was staked, what was paid to winners and what was refunded, on real trains only", () => {
    const s = aggregateRecord(fixture());
    expect(s.staked).toBe(1_000_000n + 2_000_000n + 500_000n + 1_000_000n);
    expect(s.stakedTrains).toBe(4);
    // record.csv is these rows, so its columns add up to the page: a train listed twice counts once, an open one not yet.
    expect(s.rows.reduce((n, r) => n + r.staked, 0n)).toBe(s.staked);
    expect(s.rows.reduce((n, r) => n + r.paid, 0n)).toBe(s.paid + s.refunded);
    expect(s.paid).toBe(4_201_680n);
    expect(s.refunded).toBe(500_000n + 1_000_000n);
  });

  it("mirrors the keeper's oracle figures: reads, refusals, identical and within-tolerance decisions", () => {
    const o = aggregateRecord(fixture()).oracle;
    expect(o.reads).toBe(2 + 2 + 2 + 2 + 2 + 1);
    expect(o.refusals).toBe(3);
    expect(o.eventsWithRefusals).toBe(2);
    expect(o.decided).toBe(5);
    expect(o.identical).toBe(4); // 365, 20, -43 and the two VOID reads
    expect(o.withinTolerance).toBe(1); // 373 against 401
    expect(o.maxGap).toBe(28);
    expect(o.tolerance).toBe(60);
  });

  it("says which deals paid the recipient and which refunded the payer, from the final outcome", () => {
    const d = aggregateRecord(fixture()).deals;
    expect(d).toMatchObject({ total: 3, paid: 1, refunded: 1, waiting: 1, paidAmount: 1_000_000n });
    expect(d.rows.map((r) => [r.id, r.state])).toEqual([
      [2, "waiting"],
      [1, "refunded"],
      [0, "paid"],
    ]);
  });

  it("does not count a deal refunded for want of an answer as paid, though an undecided event reads as zero", () => {
    const f = fixture();
    const refunded = deal(3, ev(13), { released: true, refundAt: T0 });
    expect(aggregateRecord({ ...f, deals: [refunded] }).deals).toMatchObject({ total: 1, paid: 0, refunded: 1, paidAmount: 0n });
  });

  it("lists every settled train latest first, with its outcome and the settle transaction when known", () => {
    const rows = aggregateRecord(fixture()).rows;
    const v2 = rows.find((r) => r.key === "v2:0")!;
    expect(v2).toMatchObject({ to: "Leeds", from: "Liverpool Lime Street", state: "ontime", outcome: -43, settleTx: { hash: "aa".repeat(32) } });
    expect(rows.find((r) => r.key === "v1:1")).toMatchObject({ to: "Preston", state: "late", outcome: 373, paid: 4_201_680n });
    expect(rows.find((r) => r.key === "v1:1")!.settleTx).toBeUndefined();
    expect(rows.find((r) => r.key === "v2:1")).toMatchObject({ state: "void" });
    expect(rows.find((r) => r.key === "v2:1")!.outcome).toBeUndefined();
    expect(rows.find((r) => r.key === "v2:2")).toMatchObject({ state: "expired" });
    for (let i = 1; i < rows.length; i++) expect(rows[i - 1]!.dueAt).toBeGreaterThanOrEqual(rows[i]!.dueAt);
  });

  it("is empty but well formed with nothing on chain", () => {
    const s = aggregateRecord({ markets: [], events: new Map(), deals: [], settleTx: new Map(), tolerance: 60 });
    expect(s.trains).toBe(0);
    expect(s.oracle.maxGap).toBeNull();
    expect(s.rows).toEqual([]);
  });
});

describe("finished deposits", () => {
  const outcome = (value: bigint, over: Partial<OracleRecord> = {}) => event([[A, value], [B, value]], over);
  const summary = (deals: DealRecord[], events: [string, OracleRecord][]) => aggregateRecord({ markets: [], events: new Map(events), deals, settleTx: new Map(), tolerance: 60 });

  it("shows the newest refund that a late or cancelled train caused", () => {
    const s = summary(
      [deal(1, ev(1)), deal(2, ev(2)), deal(3, ev(3)), deal(4, ev(4)), deal(5, ev(5), { released: false })],
      [[ev(1), outcome(660n)], [ev(2), outcome(900n)], [ev(3), outcome(120n)], [ev(4), outcome(0n, { status: "Open", reads: [] })], [ev(5), outcome(5000n)]],
    );
    expect(lastDeal(s, "refunded")).toMatchObject({ id: 2, to: "Leeds", value: 900n, limit: expect.any(Number) });
    expect(lastDeal(s, "paid")).toMatchObject({ id: 3, to: "Leeds", value: 120n });
    expect(s.deals.rows.find((d) => d.id === 4)).toEqual({ id: 4, amount: 1_000_000n, state: "refunded" });
    expect(s.deals.rows.find((d) => d.id === 5)!.value).toBeUndefined();
  });

  it("tells each in a few words", () => {
    expect(dealStory({ to: "Leeds", value: 900n })).toBe("Leeds, 15 min late");
    expect(dealStory({ to: "Leeds", value: 270n, limit: 180 })).toBe("Leeds, 4 min late on a 3 min limit");
    expect(dealStory({ to: "Leeds", value: 270n, limit: 0 })).toBe("Leeds, 4 min late");
    expect(dealStory({ to: "Leeds", value: -61n, limit: 180 })).toBe("Leeds, 1 min early");
    expect(dealStory({ to: "Leeds", value: 30n })).toBe("Leeds, on time");
    expect(dealStory({ to: "Leeds", value: VOID })).toBe("Leeds, cancelled");
  });
});

describe("record wording", () => {
  it("writes outcomes as minutes and seconds", () => {
    expect(minSec(373)).toBe("6:13 late");
    expect(minSec(-43)).toBe("0:43 early");
    expect(minSec(2091)).toBe("34:51 late");
    expect(minSec(0)).toBe("0:00 on time");
  });

  it("writes the board strip in plain words, no joined meta", () => {
    expect(recordStrip({ late: 1000, onTime: 184, deals: { paid: 1, refunded: 0 } as never })).toBe("1,184 trains settled on testnet by the oracle. 1 deposit paid out, 0 sent back.");
    expect(recordStrip({ late: 0, onTime: 1, deals: { paid: 2, refunded: 3 } as never })).toBe("1 train settled on testnet by the oracle. 2 deposits paid out, 3 sent back.");
    expect(recordStrip({ late: 1, onTime: 2, deals: { paid: 0, refunded: 0 } as never })).not.toMatch(/[\u2014\u00b7]|\bbet|odds|first/i);
  });
});
