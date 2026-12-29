import { describe, expect, it } from "vitest";
import { boardRows,
  closedEarly,
  splitOpen, dueAt, expectedText, nextListingHint, overCap, paidOut, poolResult, resultText, toRow, VOID, type MarketRecord, type OracleRecord } from "./model";
import { parseTrain } from "./label";

const at = (h: number, m: number, s = 0) => Date.UTC(2026, 11, 21, h, m, s) / 1000;

// The check market as it reads on testnet today.
const check: MarketRecord = {
  id: 0,
  event: "af55",
  route: "check:LIV-MAN",
  label: "Check market, not a real train",
  closesAt: 1797867598,
  lateAfter: 300,
  priceLate: 5250n,
  priceOn: 5250n,
  staked: 10_000_000n,
  paysIfLate: 19_047_619n,
  paysIfOn: 0n,
  positions: [{ who: "GCYE", side: "late", stake: 10_000_000n, payout: 19_047_619n }],
  status: "SettledLate",
  outcome: 365n,
};

function market(over: Partial<MarketRecord>): MarketRecord {
  return {
    ...check,
    id: 1,
    route: "gb-rail:VIC-BTN",
    label: "15:57 VIC-BTN 1W80 GX",
    closesAt: at(15, 50),
    status: "Open",
    outcome: undefined,
    staked: 0n,
    paysIfLate: 0n,
    positions: [],
    ...over,
  };
}

const oracle = (over: Partial<OracleRecord> = {}): OracleRecord => ({
  subject: "gb-rail:arr:202612218840589:BTN",
  notBefore: at(15, 50),
  disputeWindow: 0,
  status: "Open",
  reads: [],
  value: 0n,
  decidedAt: 0,
  refusals: 0,
  ...over,
});

describe("settled markets", () => {
  it("say what they paid", () => {
    expect(resultText(check)).toBe("Late: paid $1.90");
    expect(resultText(market({ status: "SettledOnTime", paysIfOn: 15_000_000n }))).toBe("On time: paid $1.50");
    expect(resultText(market({ status: "SettledOnTime" }))).toBe("On time");
    expect(resultText(market({ status: "Void", outcome: VOID, staked: 20_000_000n }))).toBe("Cancelled: refunded $2.00");
    expect(resultText(market({ status: "Void", outcome: VOID }))).toBe("Cancelled");
    expect(resultText(market({ status: "Open" }))).toBeUndefined();
  });
  it("do not call a train cancelled when the oracle never had a final answer", () => {
    expect(resultText(market({ status: "Void", staked: 20_000_000n }))).toBe("No result: refunded $2.00");
    expect(resultText(market({ status: "Void" }))).toBe("No result");
    expect(expectedText(market({ status: "Void" }), { at: 0, known: true }, 0).text).toBe("Not confirmed");
  });
  it("give the pool's result", () => {
    expect(paidOut(check)).toBe(19_047_619n);
    expect(poolResult(check)).toBe(-9_047_619n);
    expect(poolResult(market({ status: "SettledOnTime", staked: 10_000_000n, paysIfLate: 19_047_619n }))).toBe(10_000_000n);
    expect(poolResult(market({ status: "Void", staked: 20_000_000n }))).toBe(0n);
    expect(poolResult(market({}))).toBeUndefined();
  });
});

describe("due times", () => {
  it("come from the label's time on the service date", () => {
    expect(dueAt(parseTrain("15:57 VIC-BTN", "", "gb-rail:arr:202612218840589:BTN"), 0)).toEqual({ at: at(15, 57), known: true });
  });
  it("are on the next day when the service set off before midnight and gets in after it", () => {
    const crossing = parseTrain("00:05 VIC-BTN", "", "gb-rail:arr:202612218840589:BTN");
    expect(dueAt(crossing, at(23, 58) + 5 * 60)).toEqual({ at: at(23, 58) + 7 * 60, known: true });
    expect(dueAt(crossing, at(23, 58) - 6 * 3600)).toEqual({ at: at(23, 58) + 7 * 60, known: true }); // closed hours early
    // One that set off after midnight is dated the same day it arrives.
    expect(dueAt(parseTrain("00:40 VIC-BTN", "", "gb-rail:arr:202612218840589:BTN"), at(0, 38))).toEqual({ at: at(0, 40), known: true });
  });
  it("take the closing date when there is no service date, across midnight too", () => {
    expect(dueAt(parseTrain("15:57 VIC-BTN"), at(15, 50))).toEqual({ at: at(15, 57), known: true });
    expect(dueAt(parseTrain("00:05 VIC-BTN"), at(23, 58))).toEqual({ at: at(23, 58) + 7 * 60, known: true });
  });
  it("survive an early close, before midnight as well", () => {
    expect(dueAt(parseTrain("15:57 VIC-BTN"), at(15, 18))).toEqual({ at: at(15, 57), known: true });
    expect(dueAt(parseTrain("00:05 VIC-BTN"), at(23, 26))).toEqual({ at: at(23, 26) + 39 * 60, known: true });
  });
  it("say whether stakes closed early or at the usual two minutes before", () => {
    expect(closedEarly({ dueKnown: true, dueAt: 10_000, closesAt: 9_880 })).toBe(false);
    expect(closedEarly({ dueKnown: true, dueAt: 10_000, closesAt: 9_000 })).toBe(true);
    expect(closedEarly({ dueKnown: false, dueAt: 10_000, closesAt: 9_000 })).toBe(false);
  });
  it("fall back to the closing time when the label has none", () => {
    expect(dueAt(parseTrain("1W80 GX VIC-BTN"), at(15, 50))).toEqual({ at: at(15, 50), known: false });
  });
});

describe("expected column", () => {
  const due = { at: at(15, 57), known: true };
  it("waits for a read before the train is due, then says the feed is being read", () => {
    expect(expectedText(market({}), due, at(15, 40))).toEqual({ text: "No read yet", tone: "muted" });
    expect(expectedText(market({}), due, at(15, 58))).toEqual({ text: "Checking the feed", tone: "muted" });
  });
  it("shows the arrival from a read, amber when late", () => {
    const ev = oracle({ reads: [{ reporter: "A", value: 372n, observedAt: at(16, 4) }, { reporter: "B", value: 365n, observedAt: at(16, 4) }] });
    expect(expectedText(market({}), due, at(16, 4), ev)).toEqual({ text: "Arr 16:03", tone: "late" });
  });
  it("shows the settled arrival", () => {
    expect(expectedText(market({ status: "SettledOnTime", outcome: 40n }), due, at(17, 0))).toEqual({ text: "Arr 15:57", tone: "plain" });
    expect(expectedText(market({ status: "SettledLate", outcome: 365n }), { at: 0, known: false }, 0)).toEqual({ text: "6 min 5 s late", tone: "late" });
    expect(expectedText(market({ status: "Void", outcome: VOID }), due, 0).text).toBe("Cancelled");
  });
});

describe("the board", () => {
  it("lists open markets soonest first and settled ones newest first", () => {
    const now = at(15, 0);
    const rows = [
      toRow(market({ id: 1, label: "15:57 VIC-BTN" }), now),
      toRow(market({ id: 2, label: "15:20 KGX-LDS" }), now),
      toRow(check, now),
      toRow(market({ id: 3, label: "14:10 PAD-BRI", status: "SettledOnTime", outcome: 30n }), now),
    ];
    const { open, settled } = boardRows(rows);
    expect(open.map((r) => r.id)).toEqual([2, 1]);
    expect(settled.map((r) => r.id)).toEqual([0, 3]);
  });
  it("puts a very late train above ones that were due after it", () => {
    const settled = (id: number, due: [number, number], outcome: bigint) =>
      toRow(market({ id, label: `${due.map((n) => String(n).padStart(2, "0")).join(":")} VIC-BTN 1W80 GX`, closesAt: at(due[0], due[1] - 2), status: outcome >= 300n ? "SettledLate" : "SettledOnTime", outcome }), at(20, 17));
    // 22 Dec 2026: the 20:05 got in at 20:16, after the 20:07, 20:10 and 20:14
    const rows = [settled(500, [20, 5], 660n), settled(501, [20, 7], 0n), settled(502, [20, 10], 0n), settled(504, [20, 14], -97n)];
    expect(boardRows(rows).settled.map((r) => r.id)).toEqual([500, 504, 502, 501]);
  });
  it("puts trains you can back above ones already waiting, trains hours off apart, and only counts the stuck", () => {
    const now = at(15, 55);
    const row = (id: number, h: number, m: number) => toRow(market({ id, label: `${h}:${String(m).padStart(2, "0")} VIC-BTN`, closesAt: at(h, m - 2) }), now);
    const { backable, later, waiting, stuck } = splitOpen(boardRows([row(1, 12, 10), row(2, 15, 56), row(3, 16, 20), row(4, 16, 5), row(5, 20, 10), row(6, 15, 40)]).open, now);
    expect(backable.map((r) => r.id)).toEqual([4, 3]);
    expect(later.map((r) => r.id)).toEqual([5]);
    expect(waiting.map((r) => r.id)).toEqual([2, 6]);
    expect(stuck).toBe(1);
  });
  it("closes a row at its closing time", () => {
    expect(toRow(market({}), at(15, 49)).state).toBe("open");
    expect(toRow(market({}), at(15, 50)).state).toBe("closed");
    expect(toRow(check, 0).state).toBe("late");
  });
  it("tells people when to come back", () => {
    expect(nextListingHint(Date.UTC(2026, 11, 25, 12) / 1000)).toMatch(/Christmas Day/);
    expect(nextListingHint(at(2, 0))).toMatch(/05:00/);
    expect(nextListingHint(at(12, 0))).toMatch(/a few minutes before/);
  });
});

describe("the pool's limit on one market", () => {
  const empty = { staked: 0n, paysIfLate: 0n, paysIfOn: 0n };
  const pool = { value: 93_750_164n, capBps: 1000n };
  it("refuses what the contract refused on 26 Dec: 0.10 USDC late at $0.0893, with 9.4 USDC in the pool", () => {
    expect(overCap(empty, "late", 11_198_208n, 1_000_000n, pool)).toBe(true);
    expect(overCap(empty, "late", 4_572_473n, 1_000_000n, pool)).toBe(false);
  });
  it("counts what is already staked, and lets the other side offset it", () => {
    const m = { staked: 2_000_000n, paysIfLate: 11_000_000n, paysIfOn: 0n };
    expect(overCap(m, "late", 4_572_473n, 1_000_000n, pool)).toBe(true);
    expect(overCap(m, "ontime", 1_200_000n, 1_000_000n, pool)).toBe(false);
  });
  it("allows a loss exactly at the limit, as the contract does", () => {
    const p = { value: 100n, capBps: 1000n };
    expect(overCap(empty, "late", 11n, 1n, p)).toBe(false);
    expect(overCap(empty, "late", 12n, 1n, p)).toBe(true);
  });
});
