import { describe, expect, it } from "vitest";
import { GRACE, checkAmount, checkMinutes, checkRecipient, dealStatus, dealWarnings, finishedTrains, isOurs, isPractice, maxDelaySeconds, payeeFor, practiceTrain, termsLine, type DealRecord } from "./escrow";
import { VOID, type OracleRecord } from "./model";

const G = "GABCR2J27XZRA7BBBSFIFKFWA56XBFL5BXTWHIGDFY3V4WM7WIWOK3A2";
const C = "CBZ3B2Z5XINTNRHCEZZF7KLV3PYPUXVQKTIVLFTIV6KFYJPD77UMPDXC";
const ME = "GBPLC4UV4VLLKYB3DNLE5LX4SQCTZYA4KZTRUJGQUBL67CJDR7J3RWAI";
/** 22:10 UK time on 21 Dec 2026, six hours after a 16:10. */
const REFUND_AT = Date.UTC(2026, 11, 21, 22, 10) / 1000;

describe("the train for a practice deposit", () => {
  const at = (...closes: number[]) => closes.map((closesAt) => ({ closesAt }));
  it("is the soonest one that leaves time to sign in", () => {
    expect(practiceTrain(at(5000, 1299, 1300), 1000)).toEqual({ closesAt: 1300 });
  });
  it("is the one open longest when all are about to close, and none when none is open", () => {
    expect(practiceTrain(at(1060, 1200), 1000)).toEqual({ closesAt: 1200 });
    expect(practiceTrain([], 1000)).toBeUndefined();
  });
});

describe("terms line", () => {
  it("says who is paid, how much, on which train, and what happens otherwise", () => {
    expect(termsLine({ recipient: G, amount: 2_000_000n, dueAt: Date.UTC(2026, 11, 21, 16, 10) / 1000, now: Date.UTC(2026, 11, 21, 12) / 1000, to: "Wolverhampton", maxDelay: 600, refundAt: REFUND_AT })).toBe(
      "Pays GABC…K3A2 $0.20 if the 16:10 to Wolverhampton arrives within 10 minutes of its timetable. Otherwise you get it back. A cancelled train refunds you, and so does one with no result by 22:10.",
    );
  });

  it("tells two trains to one station apart, and names a venue it knows", () => {
    const t = { recipient: G, amount: 2_000_000n, dueAt: Date.UTC(2026, 11, 21, 11, 35) / 1000, now: Date.UTC(2026, 11, 21, 9) / 1000, to: "Clapham Junction", maxDelay: 600, refundAt: REFUND_AT };
    expect(termsLine({ ...t, from: "Kingston", name: "the practice venue" })).toContain("Pays the practice venue $0.20 if the 11:35 from Kingston to Clapham Junction arrives");
    expect(termsLine({ ...t, from: "Kingston" })).not.toBe(termsLine({ ...t, from: "Epsom" }));
  });

  it("says which day when the train is not today", () => {
    const tomorrow = Date.UTC(2026, 11, 22, 16, 10) / 1000;
    expect(termsLine({ recipient: G, amount: 2_000_000n, dueAt: tomorrow, now: tomorrow - 24 * 3600, to: "Leeds", maxDelay: 600, refundAt: tomorrow + 6 * 3600 })).toBe(
      "Pays GABC…K3A2 $0.20 if the 16:10 to Leeds on Tue 22 Dec arrives within 10 minutes of its timetable. Otherwise you get it back. A cancelled train refunds you, and so does one with no result by 22:10 on Tue 22 Dec.",
    );
  });

  it("reads one minute and zero minutes plainly", () => {
    expect(termsLine({ recipient: C, amount: 10_000_000n, dueAt: Date.UTC(2026, 11, 21, 9, 2) / 1000, now: Date.UTC(2026, 11, 21, 8) / 1000, to: "Leeds", maxDelay: 60, refundAt: REFUND_AT })).toContain("arrives within 1 minute of its timetable");
    expect(termsLine({ recipient: C, amount: 10_000_000n, dueAt: Date.UTC(2026, 11, 21, 9, 2) / 1000, now: Date.UTC(2026, 11, 21, 8) / 1000, to: "Leeds", maxDelay: 0, refundAt: REFUND_AT })).toContain("arrives no later than its timetable");
  });

  it("turns minutes into the contract's max_delay in seconds", () => {
    expect(maxDelaySeconds(10)).toBe(600n);
    expect(maxDelaySeconds(0)).toBe(0n);
  });
});

describe("recipient address", () => {
  it("takes a G account or a C contract, trimmed", () => {
    expect(checkRecipient(` ${G} `)).toEqual({ ok: true, value: G });
    expect(checkRecipient(C)).toEqual({ ok: true, value: C });
  });

  it("refuses empty, malformed, muxed and secret-key input in words", () => {
    expect(checkRecipient("")).toMatchObject({ ok: false, error: expect.stringMatching(/Paste/) });
    expect(checkRecipient(G.slice(0, -1) + "B")).toMatchObject({ ok: false, error: expect.stringMatching(/not a Stellar address/) });
    expect(checkRecipient("hello")).toMatchObject({ ok: false });
    expect(checkRecipient("MA7QYNF7SOWQ3GLR2BGMZEHXAVIRZA4KVWLTJJFC7MGXUA74P7UJUAAAAAAAAAAAAAAJE")).toMatchObject({ ok: false, error: expect.stringMatching(/Muxed/) });
    expect(checkRecipient("SBV2Y7V3X3ZQ6Q3ZWQ5Y4K5Y3WQ2V5XQ2Y5Q3ZQ6Q3ZWQ5Y4K5Y3WQ")).toMatchObject({ ok: false, error: expect.stringMatching(/secret key/) });
  });

  it("refuses paying your own account", () => {
    expect(checkRecipient(ME, ME)).toMatchObject({ ok: false, error: expect.stringMatching(/own account/) });
  });
});

describe("amount", () => {
  it("parses testnet USDC into token units", () => {
    expect(checkAmount("0.20")).toEqual({ ok: true, value: 2_000_000n });
    expect(checkAmount("$1")).toEqual({ ok: true, value: 10_000_000n });
    expect(checkAmount("0.01")).toEqual({ ok: true, value: 100_000n });
  });

  it("refuses nothing, zero, too many decimals and more than the balance", () => {
    expect(checkAmount("")).toMatchObject({ ok: false });
    expect(checkAmount("abc")).toMatchObject({ ok: false });
    expect(checkAmount("0")).toMatchObject({ ok: false, error: expect.stringMatching(/least.*\$0\.01/) });
    expect(checkAmount("0.001")).toMatchObject({ ok: false, error: expect.stringMatching(/least.*\$0\.01/) });
    expect(checkAmount("0.155")).toMatchObject({ ok: false, error: expect.stringMatching(/whole cents/) });
    expect(checkAmount("0.00000001")).toMatchObject({ ok: false });
    expect(checkAmount("0.60", 5_000_000n)).toMatchObject({ ok: false, error: "Your account holds $0.50. Type that or less." });
    expect(checkAmount("0.50", 5_000_000n)).toEqual({ ok: true, value: 5_000_000n });
  });
});

describe("minutes", () => {
  it("takes whole minutes from 0 to 120", () => {
    expect(checkMinutes("10")).toEqual({ ok: true, value: 10 });
    expect(checkMinutes(" 0 ")).toEqual({ ok: true, value: 0 });
    expect(checkMinutes("120")).toEqual({ ok: true, value: 120 });
  });

  it("refuses fractions, negatives, words and more than 120", () => {
    for (const t of ["", "1.5", "-5", "ten"]) expect(checkMinutes(t)).toMatchObject({ ok: false });
    expect(checkMinutes("121")).toMatchObject({ ok: false, error: expect.stringMatching(/120/) });
  });
});

const deal = (over: Partial<DealRecord> = {}): DealRecord => ({
  id: 3,
  sender: ME,
  recipient: G,
  token: C,
  amount: 2_000_000n,
  oracle: C,
  event: "ab".repeat(32),
  maxDelay: 600,
  released: false,
  ...over,
});

const event = (over: Partial<OracleRecord> = {}): OracleRecord => ({
  subject: "gb-rail:arr:202612217143711:WVH",
  notBefore: 1000,
  disputeWindow: 0,
  status: "Open",
  reads: [],
  value: 0n,
  decidedAt: 0,
  refusals: 0,
  ...over,
});

describe("deal status", () => {
  const NOW = 10_000;

  it("waits while the oracle is open, and with no event read yet", () => {
    expect(dealStatus(deal(), event(), NOW)).toMatchObject({ state: "waiting", canRelease: false });
    expect(dealStatus(deal(), undefined, NOW)).toMatchObject({ state: "waiting", canRelease: false });
  });

  it("is ready to pay the recipient when the train is within the limit, early included", () => {
    for (const value of [600n, 0n, -45n]) {
      const s = dealStatus(deal(), event({ status: "Final", value, decidedAt: NOW - 5 }), NOW);
      expect(s).toMatchObject({ state: "pay", canRelease: true, payee: "recipient" });
    }
  });

  it("is ready to refund the sender when the train is later than the limit or cancelled", () => {
    expect(dealStatus(deal(), event({ status: "Final", value: 601n }), NOW)).toMatchObject({ state: "refund", canRelease: true, payee: "sender" });
    const cancelled = dealStatus(deal(), event({ status: "Final", value: VOID }), NOW);
    expect(cancelled).toMatchObject({ state: "refund", payee: "sender" });
    expect(cancelled.text).toMatch(/did not run/);
  });

  it("waits out a dispute window, then treats the proposal as final", () => {
    const proposed = event({ status: "Proposed", value: 120n, decidedAt: NOW - 100, disputeWindow: 300 });
    expect(dealStatus(deal(), proposed, NOW)).toMatchObject({ state: "proposed", canRelease: false });
    expect(dealStatus(deal(), proposed, NOW + 200)).toMatchObject({ state: "pay", canRelease: true });
  });

  it("holds while disputed", () => {
    expect(dealStatus(deal(), event({ status: "Disputed" }), NOW)).toMatchObject({ state: "disputed", canRelease: false });
  });

  it("says who was paid once released, and never offers release again", () => {
    expect(dealStatus(deal({ released: true }), event({ status: "Final", value: 30n }), NOW)).toMatchObject({ state: "paid", canRelease: false, payee: "recipient" });
    expect(dealStatus(deal({ released: true }), event({ status: "Final", value: 900n }), NOW)).toMatchObject({ state: "refunded", canRelease: false, payee: "sender" });
    expect(dealStatus(deal({ released: true }), undefined, NOW)).toMatchObject({ canRelease: false });
  });

  it("explains the outcome against the limit", () => {
    expect(dealStatus(deal(), event({ status: "Final", value: 240n }), NOW).text).toMatch(/^It arrived 4 min late, inside the 10 minute limit\. /);
    expect(dealStatus(deal(), event({ status: "Final", value: 840n }), NOW).text).toMatch(/^It arrived 14 min late, past the 10 minute limit\. /);
    expect(dealStatus(deal({ maxDelay: 0 }), event({ status: "Final", value: -30n }), NOW).text).toMatch(/^It arrived 30 s early, no later than the timetable\. /);
  });

  it("decides the payee exactly as the contract does", () => {
    expect(payeeFor(600n, 600)).toBe("recipient");
    expect(payeeFor(601n, 600)).toBe("sender");
    expect(payeeFor(VOID, 600)).toBe("sender");
    expect(payeeFor(0n, 0)).toBe("recipient");
  });
});

describe("a deal the oracle never decides", () => {
  const d = deal({ refundAt: REFUND_AT });

  it("says when it will refund, then offers the refund from that second", () => {
    const before = dealStatus(d, event(), REFUND_AT - 1);
    expect(before).toMatchObject({ state: "waiting", canRelease: false });
    expect(before.text).toContain("With no result by 22:10, the payer gets it back.");
    expect(dealStatus(d, event(), REFUND_AT)).toMatchObject({ state: "refund", canRelease: true, payee: "sender" });
    expect(dealStatus(d, undefined, REFUND_AT)).toMatchObject({ state: "refund", canRelease: true, payee: "sender" });
    expect(dealStatus(d, event({ status: "Disputed" }), REFUND_AT)).toMatchObject({ state: "refund", canRelease: true });
  });

  it("says a read was refused instead of still waiting for the train", () => {
    const refused = dealStatus(d, event({ refusals: 1 }), REFUND_AT - 1);
    expect(refused).toMatchObject({ state: "waiting", title: "No answer yet: a check was refused", canRelease: false });
    expect(refused.text).toContain("If the checks never agree, the payer gets it back from 22:10.");
    // A refusal along the way does not matter once the reporters agree, or once the refund is due.
    expect(dealStatus(d, event({ refusals: 1, status: "Final", value: 0n }), REFUND_AT - 1)).toMatchObject({ state: "pay" });
    expect(dealStatus(d, event({ refusals: 1 }), REFUND_AT)).toMatchObject({ state: "refund", canRelease: true });
  });

  it("still pays from a final outcome after the refund time, as the contract does", () => {
    expect(dealStatus(d, event({ status: "Final", value: 0n }), REFUND_AT + 60)).toMatchObject({ state: "pay", payee: "recipient" });
  });

  it("goes back 7 days after the refund time, even with an outcome that would have paid", () => {
    const inTime = event({ status: "Final", value: 0n });
    expect(dealStatus(d, inTime, REFUND_AT + GRACE - 1)).toMatchObject({ state: "pay" });
    expect(dealStatus(d, inTime, REFUND_AT + GRACE)).toMatchObject({ state: "refund", canRelease: true, payee: "sender" });
  });

  it("says it was refunded once released", () => {
    expect(dealStatus({ ...d, released: true }, event(), REFUND_AT + 60)).toMatchObject({ state: "refunded", payee: "sender", canRelease: false });
  });

  it("still says refunded when the oracle answers after the refund", () => {
    const answered = event({ status: "Final", value: 0n, decidedAt: REFUND_AT + 90 });
    const now = REFUND_AT + 600;
    // From the event alone it cannot tell, so it says only that the deal is done.
    expect(dealStatus({ ...d, released: true }, answered, now)).toMatchObject({ title: "Released", canRelease: false });
    // The release transaction settles it.
    expect(dealStatus({ ...d, released: true }, answered, now, d.sender)).toMatchObject({ state: "refunded", payee: "sender" });
    expect(dealStatus({ ...d, released: true }, answered, now, d.recipient)).toMatchObject({ state: "paid", payee: "recipient" });
  });

  it("promises no refund time on the first escrow, which had none", () => {
    const old = dealStatus(deal(), event(), REFUND_AT);
    expect(old).toMatchObject({ state: "waiting", canRelease: false });
    expect(old.text).not.toMatch(/no result/i);
  });
});

describe("a deal someone was sent a link to", () => {
  const ours = { usdc: "USDC", oracle: "ORACLE" };
  const due = REFUND_AT - 6 * 3600;
  const good = deal({ token: "USDC", oracle: "ORACLE", refundAt: REFUND_AT });

  it("has nothing to warn about when it was made on this site", () => {
    expect(dealWarnings(good, ours, due)).toEqual([]);
    expect(isOurs(good, ours)).toBe(true);
  });

  it("warns about another token and another oracle", () => {
    expect(dealWarnings({ ...good, token: C }, ours, due)).toEqual([expect.stringContaining("not Circle's testnet USDC")]);
    expect(dealWarnings({ ...good, oracle: G }, ours, due)).toEqual([expect.stringContaining("another oracle")]);
    expect(isOurs({ ...good, token: C }, ours)).toBe(false);
    expect(isOurs({ ...good, oracle: G }, ours)).toBe(false);
  });

  it("warns when the refund time leaves the oracle under an hour", () => {
    expect(dealWarnings({ ...good, refundAt: due + 3599 }, ours, due)).toEqual([expect.stringContaining("little or no time")]);
    expect(dealWarnings({ ...good, refundAt: due + 3600 }, ours, due)).toEqual([]);
    expect(dealWarnings({ ...good, refundAt: due }, ours, undefined)).toEqual([]);
  });

  it("warns when it was locked after deposits closed or after the oracle had answered, however it was locked", () => {
    const t = { closedAt: due - 120, decidedAt: due + 900 };
    expect(dealWarnings(good, ours, due, { ...t, lockedAt: due - 7200 })).toEqual([]);
    expect(dealWarnings(good, ours, due, { ...t, lockedAt: due - 90 })).toEqual([]);
    expect(dealWarnings(good, ours, due, { ...t, lockedAt: due - 60 })).toEqual([expect.stringContaining("after deposits on this train closed at 16:08")]);
    expect(dealWarnings(good, ours, due, { ...t, lockedAt: due + 900 })).toEqual([expect.stringContaining("after the oracle had settled this train at 16:25")]);
    expect(dealWarnings(good, ours, due, { closedAt: due - 120 })).toEqual([]);
  });

  it("knows a practice deposit by its refund time, and never takes a train that got in early for one", () => {
    const early = { status: "Final" as const, decidedAt: due - 300 };
    expect(isPractice({ refundAt: due + 6 * 3600 }, early)).toBe(false);
    expect(isPractice({ refundAt: due + 7 * 86_400 }, early)).toBe(true);
    expect(isPractice({ refundAt: due + 7 * 86_400 }, { status: "Open", decidedAt: 0 })).toBe(false);
    expect(isPractice({}, early)).toBe(false);
  });

  it("practises on the last train clearly late and the last clearly on time", () => {
    const m = (id: number, status: string, outcome?: bigint) => ({ id, status, closesAt: id, ...(outcome === undefined ? {} : { outcome }) });
    const all = [m(1, "SettledLate", 900n), m(2, "SettledOnTime", 30n), m(3, "SettledLate", 420n), m(4, "SettledOnTime", 280n), m(5, "Void", 9999n), m(6, "Open")];
    const got = finishedTrains(all);
    expect([got.late?.id, got.onTime?.id]).toEqual([1, 2]);
    expect(finishedTrains([])).toEqual({ late: undefined, onTime: undefined });
  });
});
