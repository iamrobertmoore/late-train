import { describe, expect, it } from "vitest";
import { bookedHash, requestProblem, shortfalls } from "./request";
import { parseRoute } from "../router";
import { depositsOf } from "./deposits";
import type { DealRecord } from "./escrow";
import type { OracleRecord } from "./model";

const VENUE = "CABJWLZDZCNVOIXQELI73UOIPGADRNHN4YCDIPUQ7SYZBZ255HFKRVMY";
const GUEST = "GA4JS4B2H6U4YUKZTBWASVI3MQC3DJQT5RKUMYFLP47TCRPIXQZAGMBW";
const DUE = Date.UTC(2026, 11, 31, 19, 12) / 1000;
const deal = (id: number, over: Partial<DealRecord> = {}): DealRecord => ({ id, sender: GUEST, recipient: VENUE, token: "T", amount: 2_000_000n, oracle: "O", event: `e${id}`, maxDelay: 600, refundAt: DUE + 21_600, released: false, ...over });
const arrived = (late: number): OracleRecord => ({ subject: "s", notBefore: 0, disputeWindow: 0, status: "Final", reads: [], value: BigInt(late), decidedAt: DUE + late + 40, refusals: 0 });

describe("one account's deposits", () => {
  const now = DUE + 1800;
  const events = new Map([["e1", arrived(60)], ["e2", arrived(900)], ["e3", arrived(0)]]);
  const all = [deal(1, { released: true }), deal(2, { released: true }), deal(3), deal(4), deal(5, { recipient: GUEST, sender: VENUE }), deal(6, { recipient: "someone else", sender: "another" })];

  it("gives a venue its own, newest first, and nobody else's", () => {
    const d = depositsOf(VENUE, all, events, now);
    expect(d.toYou.map((r) => [r.id, r.state])).toEqual([[4, "waiting"], [3, "pay"], [2, "refunded"], [1, "paid"]]);
    expect(d.byYou.map((r) => r.id)).toEqual([5]);
  });

  it("adds up what is locked for it and what it was paid, never what went back", () => {
    const d = depositsOf(VENUE, [...all, deal(7, { event: "e2" })], events, now);
    expect(d.paid).toBe(2_000_000n);
    expect(d.held).toBe(4_000_000n);
  });

  it("is empty for an account with none", () => {
    expect(depositsOf("nobody", all, events, now)).toEqual({ toYou: [], byYou: [], held: 0n, paid: 0n });
  });
});

describe("a deposit set against the request in its link", () => {
  const ask = { to: VENUE, amount: 2_000_000n, minutes: 10, what: "Table for two, 7:30pm", at: "ECR", by: "19:30" };
  const train = { toCrs: "ECR", dueAt: DUE, lockedAt: DUE - 3 * 3600 };

  it("carries the booking in the deposit's own link", () => {
    expect(parseRoute(bookedHash(41, ask))).toEqual({ name: "deal", id: 41, request: ask });
    expect(parseRoute("#/pay/41")).toEqual({ name: "deal", id: 41 });
    expect(parseRoute("#/pay/41?for=Table")).toEqual({ name: "deal", id: 41 });
  });

  it("says nothing when it is what was asked for, or better", () => {
    expect(shortfalls(ask, deal(1), train)).toEqual([]);
    expect(shortfalls(ask, deal(1, { amount: 3_000_000n, maxDelay: 900 }), train)).toEqual([]);
    expect(shortfalls(ask, deal(1))).toEqual([]);
  });

  it("names each way it falls short", () => {
    const short = shortfalls(ask, deal(1, { recipient: GUEST, amount: 100_000n, maxDelay: 60 }), { ...train, toCrs: "GTW" });
    expect(short).toHaveLength(4);
    expect(short[1]).toBe("It holds $0.01, and the request was for $0.20.");
    expect(shortfalls(ask, deal(1), { ...train, dueAt: DUE + 3600 })).toEqual(["The request was for a train arriving at East Croydon by 19:30."]);
  });

  it("tells a signed-in guest why the button is dead", () => {
    expect(requestProblem(ask, { address: VENUE, usdc: 5_000_000n })).toMatch(/pays the account you are signed in with/);
    expect(requestProblem({ to: VENUE, amount: 200_000_000n }, { address: GUEST, usdc: 5_000_000n })).toMatch(/asks for \$20\.00 and your account holds \$0\.50/);
    expect(requestProblem(ask, { address: GUEST, usdc: 5_000_000n })).toBeUndefined();
    expect(requestProblem(ask)).toBeUndefined();
  });

  it("opens an account's list from a link, and drops an address that is not one", () => {
    expect(parseRoute(`#/deposits?to=${VENUE}`)).toEqual({ name: "deposits", address: VENUE });
    expect(parseRoute("#/deposits?to=hello")).toEqual({ name: "deposits" });
    expect(parseRoute("#/deposits")).toEqual({ name: "deposits" });
  });
});
