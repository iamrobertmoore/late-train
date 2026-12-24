import { describe, expect, it } from "vitest";
import { buildReplay, darwinTime, replayTitle, watchPoints, type ChainSnapshot, type Poll, type Recording } from "./build";

const H = (n: number) => n.toString(16).padStart(64, "0");
const EV = "ab".repeat(32);
const A = "GABCR2J27XZRA7BBBSFIFKFWA56XBFL5BXTWHIGDFY3V4WM7WIWOK3A2";
const B = "GBPLC4UV4VLLKYB3DNLE5LX4SQCTZYA4KZTRUJGQUBL67CJDR7J3RWAI";
const iso = (unix: number) => new Date(unix * 1000).toISOString().replace(".000", "");
const T0 = 1797868500; // 16:05 UTC, 21 Dec 2026

function chain(): ChainSnapshot {
  const market = (label: string, status: string) => ({
    closes_at: String(T0 + 600),
    event: EV,
    label,
    late_after: "300",
    outcome: "535",
    price_late_bps: "5250",
    price_on_bps: "5250",
    route: "BHM-WVH",
    status: [status],
  });
  return {
    market: "CMARKET",
    oracle: "CORACLE",
    config: { max_age: "180", tolerance: "60" },
    reporters: [A, B],
    markets: {
      "0": { ...market("Check market, not a real train", "SettledLate"), route: "check:1" },
      "1": market("16:10 Wolverhampton from Birmingham New Street", "SettledLate"),
      "2": market("16:40 Crewe from London Euston", "Open"),
    },
    oracleEvents: { [EV]: { decided_at: String(T0 + 1210), dispute_window: "0", not_before: String(T0), subject: "gb-rail:arr:202612217143709:WVH", value: "535" } },
    marketLog: [
      { at: iso(T0 + 5), ledger: 1, tx: H(1), topic: ["listed", "1"], value: {} },
      { at: iso(T0 + 30), ledger: 2, tx: H(2), topic: ["backed", "1"], value: { who: "GBACKER", side: ["OnTime"], stake: "1000000", payout: "1904761" } },
      { at: iso(T0 + 1215), ledger: 3, tx: H(3), topic: ["settled", "1"], value: { outcome: "535", pool_result: "1000000", status: ["SettledLate"] } },
      { at: iso(T0 + 40), ledger: 4, tx: H(4), topic: ["listed", "2"], value: {} },
    ],
    oracleLog: [
      { at: iso(T0 + 1), ledger: 1, tx: H(10), topic: ["opened", EV], value: { subject: "x" } },
      { at: iso(T0 + 1210), ledger: 5, tx: H(12), topic: ["reported", EV], value: { reporter: B, value: "535", observed_at: String(T0 + 1204) } },
      { at: iso(T0 + 1200), ledger: 4, tx: H(11), topic: ["reported", EV], value: { reporter: A, value: "535", observed_at: String(T0 + 1195) } },
    ],
  };
}

describe("building the replay", () => {
  it("keeps settled trains only, says why the rest are left out, and orders reports by when they reached the chain", () => {
    const keeper = { markets: { "1": { trainid: "1J58", tx: { reports: [{ hash: H(11), read: "marketplace: arrived 16:18:55 (+8m55s)" }] } } } };
    const r = buildReplay({ recordedOn: "2026-12-21", chain: chain(), keeper });
    expect(r.title).toBe("Replay of real trains recorded on 21 Dec 2026");
    expect(r.markets.map((m) => m.id)).toEqual([1]);
    expect(r.left).toEqual([
      { id: 0, why: "a check market, not a train" },
      { id: 2, why: "never settled on this contract" },
    ]);
    const m = r.markets[0]!;
    expect(m.headcode).toBe("1J58");
    expect(m.openTx).toBe(H(10));
    expect(m.listedAt).toBe(T0 + 5);
    expect(m.reports.map((x) => x.reporter)).toEqual([A, B]);
    expect(m.reports[0]).toMatchObject({ tx: H(11), value: 535, observedAt: T0 + 1195, source: "marketplace", said: "arrived 16:18:55 (+8m55s)" });
    expect(m.reports[1]!.said).toBeUndefined();
    expect(m.backs).toEqual([{ at: T0 + 30, tx: H(2), who: "GBACKER", side: "ontime", stake: 1000000, payout: 1904761 }]);
    expect(m).toMatchObject({ settleTx: H(3), settledAt: T0 + 1215, status: "SettledLate", outcome: 535, poolResult: 1000000, priceLate: 5250, decidedAt: T0 + 1210 });
    // Starts on a whole minute about five minutes before the first listing and ends after the last settlement.
    expect(r.start % 60).toBe(0);
    expect(r.start).toBeLessThanOrEqual(T0 + 5 - 300);
    expect(r.end).toBeGreaterThanOrEqual(T0 + 1215 + 90);
    expect(r.cfg).toEqual({ maxAge: 180, tolerance: 60 });
  });

  it("carries no secrets: only public keys, hashes and labels", () => {
    const text = JSON.stringify(buildReplay({ recordedOn: "2026-12-21", chain: chain() }));
    expect(text).not.toMatch(/\bS[A-Z2-7]{55}\b/);
    expect(text).not.toMatch(/secret|apikey|x-apikey/i);
  });

  it("keeps one stretch of the evening when given a window, and says why the rest are left out", () => {
    const inside = buildReplay({ recordedOn: "2026-12-21", chain: chain(), window: { from: T0, to: T0 + 1300 } });
    expect(inside.markets.map((m) => m.id)).toEqual([1]);
    const c = chain();
    c.markets["3"] = { ...c.markets["1"]!, label: "16:12 Wolverhampton from Birmingham New Street" };
    c.marketLog.push(
      { at: iso(T0 + 50), ledger: 6, tx: H(5), topic: ["listed", "3"], value: {} },
      { at: iso(T0 + 1250), ledger: 7, tx: H(6), topic: ["settled", "3"], value: { outcome: "535", pool_result: "0", status: ["SettledLate"] } },
    );
    const later = buildReplay({ recordedOn: "2026-12-21", chain: c, window: { from: T0 + 10, to: T0 + 9999 } });
    expect(later.markets.map((m) => m.id)).toEqual([3]);
    expect(later.left).toContainEqual({ id: 1, why: "outside the replayed stretch of the evening" });
    expect(() => buildReplay({ recordedOn: "2026-12-21", chain: chain(), window: { from: T0, to: T0 + 1000 } })).toThrow(/no settled markets/);
  });

  it("opens on the first listing with no lead-in, so the board is never empty", () => {
    const r = buildReplay({ recordedOn: "2026-12-21", chain: chain(), leadIn: 0 });
    expect(r.start).toBe(T0 + 5);
  });

  it("carries a deal on a replayed train once released, with who the outcome paid", () => {
    const c = chain();
    c.deals = {
      "3": { amount: "1000000", event: EV, max_delay: "600", released: true },
      "4": { amount: "2000000", event: EV, max_delay: "300", released: true },
      "5": { amount: "2000000", event: "cd".repeat(32), max_delay: "600", released: true },
    };
    const releases = [
      { deal: 3, at: T0 + 1300, tx: H(20) },
      { deal: 4, at: T0 + 1310, tx: H(21) },
      { deal: 5, at: T0 + 1320, tx: H(22) },
    ];
    const r = buildReplay({ recordedOn: "2026-12-21", chain: c, releases });
    // 535 s late: inside 600 s pays the recipient, past 300 s refunds the payer; deal 5 is on no replayed train.
    expect(r.deals).toEqual([
      { id: 3, market: 1, amount: 1000000, maxDelay: 600, payee: "recipient", releasedAt: T0 + 1300, releaseTx: H(20) },
      { id: 4, market: 1, amount: 2000000, maxDelay: 300, payee: "sender", releasedAt: T0 + 1310, releaseTx: H(21) },
    ]);
    expect(r.end).toBeGreaterThanOrEqual(T0 + 1310 + 90);
    expect(buildReplay({ recordedOn: "2026-12-21", chain: c }).deals).toBeUndefined();
  });

  it("leaves out a recorded train that arrived before the replay starts", () => {
    const rec = (rid: string, ata: string, polled: string): Recording => ({
      meta: { rid, headcode: "2U40", operator: "SE", origin: "VIC", destination: "GRV", std: "2026-12-21T15:03:00", sta: ata },
      polls: [{ ts: polled, source: "rdm-board", parsed: { found: true, ata } }],
    });
    const r = buildReplay({
      recordedOn: "2026-12-21",
      chain: chain(),
      recordings: [rec("1", "2026-12-21T15:30:00", "2026-12-21T15:31:00Z"), rec("2", "2026-12-21T16:10:00", "2026-12-21T16:11:00Z")],
    });
    expect(r.watched.map((w) => w.rid)).toEqual(["2"]);
  });

  it("refuses an evening with nothing settled", () => {
    const c = chain();
    c.marketLog = c.marketLog.filter((e) => e.topic[0] !== "settled");
    expect(() => buildReplay({ recordedOn: "2026-12-21", chain: c })).toThrow(/no settled markets/);
  });
});

describe("recorded reads", () => {
  it("reads Darwin's local times, dropping the fraction", () => {
    expect(darwinTime("2026-12-21T16:13:00.5999999")).toBe(Date.UTC(2026, 11, 21, 16, 13, 0) / 1000);
    expect(darwinTime(null)).toBeUndefined();
    expect(darwinTime("2026-07-01T10:00:00", 3600)).toBe(Date.UTC(2026, 6, 1, 9, 0, 0) / 1000);
    expect(replayTitle("2026-12-26")).toBe("Replay of real trains recorded on 26 Dec 2026");
  });

  it("keeps the reads that change the board, starting from the last one before the replay", () => {
    const p = (ts: string, source: string, eta: string | null, ata: string | null = null): Poll => ({ ts, source, parsed: { found: true, eta, ata } });
    const polls = [
      p("2026-12-21T15:40:00Z", "rdm-board", "2026-12-21T16:12:00"),
      p("2026-12-21T15:45:00Z", "rdm-board", "2026-12-21T16:13:00"),
      p("2026-12-21T15:45:02Z", "hux-service", "2026-12-21T16:13:00"),
      p("2026-12-21T15:51:00Z", "rdm-board", "2026-12-21T16:13:00"),
      p("2026-12-21T15:52:00Z", "rdm-board", "2026-12-21T16:14:30"),
      p("2026-12-21T16:15:00Z", "rdm-board", null, "2026-12-21T16:14:50"),
      p("2026-12-21T16:15:01Z", "hux-service", null, "2026-12-21T16:14:50"),
      p("2026-12-21T16:30:00Z", "rdm-board", null, "2026-12-21T16:14:50"),
    ];
    const from = Date.UTC(2026, 11, 21, 15, 50) / 1000;
    const { points, agree } = watchPoints(polls, from, from + 3600);
    expect(agree).toBe(true);
    expect(points.map((x) => [x.at - from, x.eta && x.eta - from, x.ata && x.ata - from])).toEqual([
      [-300, 23 * 60, undefined],
      [120, 24 * 60 + 30, undefined],
      [25 * 60, undefined, 24 * 60 + 50],
    ]);
    const split = [...polls, p("2026-12-21T15:52:03Z", "hux-service", "2026-12-21T16:20:00")];
    expect(watchPoints(split, from, from + 3600).agree).toBe(false);
  });
});
