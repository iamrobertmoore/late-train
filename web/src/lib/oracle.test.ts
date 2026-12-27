import { describe, expect, it } from "vitest";
import { arrivalWords, effectiveStatus, oraclePanel } from "./oracle";
import { VOID, type OracleRecord } from "./model";

const A = "GABCR2J27XZRA7BBBSFIFKFWA56XBFL5BXTWHIGDFY3V4WM7WIWOK3A2";
const B = "GBPLC4UV4VLLKYB3DNLE5LX4SQCTZYA4KZTRUJGQUBL67CJDR7J3RWAI";
const cfg = { maxAge: 180, tolerance: 60 };
const t0 = Date.UTC(2026, 11, 21, 15, 30) / 1000;

const ev = (over: Partial<OracleRecord>): OracleRecord => ({
  subject: "s",
  notBefore: t0 - 600,
  disputeWindow: 0,
  status: "Open",
  reads: [],
  value: 0n,
  decidedAt: 0,
  refusals: 0,
  ...over,
});

describe("oracle panel", () => {
  it("waits for both reporters", () => {
    const p = oraclePanel(ev({ reads: [{ reporter: A, value: 372n, observedAt: t0 }] }), [A, B], cfg, t0 + 9);
    expect(p.lines.map((l) => l.state)).toEqual(["Fresh", "Waiting"]);
    expect(p.lines[0]!.reading).toBe("6 min 12 s late, read 15:30:00");
    expect(p.agreement.state).toBe("Waiting");
    expect(p.freshness).toBe("Newest read 9 s ago, limit 180 s");
    expect(p.freshState).toBe("Fresh");
    expect(p.decision.state).toBe("Waiting");
  });
  it("marks a stale read and a disagreement", () => {
    const p = oraclePanel(
      ev({ reads: [{ reporter: A, value: 372n, observedAt: t0 - 200 }, { reporter: B, value: 500n, observedAt: t0 }], refusals: 2 }),
      [A, B],
      cfg,
      t0,
    );
    expect(p.lines.map((l) => l.state)).toEqual(["Stale", "Fresh"]);
    expect(p.agreement).toEqual({ text: "Spread 128 s, tolerance 60 s", state: "Disagrees" });
    expect(p.refusals).toBe(2);
    expect(oraclePanel(ev({}), [A, B], cfg, t0).freshState).toBe("Waiting");
  });
  it("shows the decision once final", () => {
    const p = oraclePanel(
      ev({ status: "Final", value: 365n, decidedAt: t0, reads: [{ reporter: A, value: 372n, observedAt: t0 - 5 }, { reporter: B, value: 365n, observedAt: t0 - 2 }] }),
      [A, B],
      cfg,
      t0 + 3600,
    );
    expect(p.lines.map((l) => l.state)).toEqual(["Counted", "Counted"]);
    expect(p.agreement.state).toBe("Agrees");
    expect(p.decision).toEqual({ text: "6 min 5 s late, written 15:30:00", state: "Final" });
  });
  it("stops saying Waiting once a deposit went back because the reads never agreed", () => {
    const refused = { hash: "ab", at: t0, reads: [{ reporter: A, value: 360 }, { reporter: B, value: 421 }] };
    const p = oraclePanel(ev({ refusals: 1 }), [A, B], cfg, t0 + 90_000, { refused });
    expect(p.lines.map((l) => l.state)).toEqual(["Refused", "Refused"]);
    expect(p.lines[1]!.reading).toBe("7 min 1 s late, turned down");
    expect(p.agreement).toEqual({ text: "Reads were 61 s apart, limit 60 s", state: "Disagrees" });
    expect(p.decision.state).toBe("No answer");
    expect(p.refusedTx).toBe("ab");
    // A deal that was released on a real answer still shows that answer.
    expect(oraclePanel(ev({ status: "Final", value: 365n, decidedAt: t0 }), [A, B], cfg, t0 + 60, {}).decision.state).toBe("Final");
  });
  it("treats a proposal past its dispute window as final", () => {
    const e = ev({ status: "Proposed", decidedAt: t0, disputeWindow: 600 });
    expect(effectiveStatus(e, t0 + 599)).toBe("Proposed");
    expect(effectiveStatus(e, t0 + 600)).toBe("Final");
  });
  it("says when the train did not run", () => {
    const p = oraclePanel(ev({ status: "Final", value: -(2n ** 127n), decidedAt: t0 }), [A, B], cfg, t0);
    expect(p.decision.text).toMatch(/^Did not run/);
  });
});

describe("the arrival in a passenger's words", () => {
  const reads = (a: bigint, b: bigint) => [{ reporter: A, value: a, observedAt: t0 }, { reporter: B, value: b, observedAt: t0 + 18 }];
  const words = (over: Partial<OracleRecord>, ended?: Parameters<typeof arrivalWords>[4]) => arrivalWords(ev(over), [A, B], cfg, t0 + 30, ended);

  it("says what both checks said and which one is used", () => {
    expect(words({ status: "Final", reads: reads(255n, 240n), value: 240n })).toBe(
      "It was checked twice, separately: one had it in 4 min 15 s late and the other 4 min late. That is within a minute, so it counts, and the earlier time, 4 min late, is the one used.",
    );
    expect(words({ status: "Final", reads: reads(240n, 240n), value: 240n })).toBe("It was checked twice, separately: both had it in 4 min late. That is within a minute, so it counts.");
    expect(words({ status: "Final", reads: reads(VOID, VOID), value: VOID })).toMatch(/every check said the train did not run/);
  });

  it("says what is still to come before the train is in", () => {
    expect(words({})).toMatch(/^When it gets in, the time is checked twice, separately\. Nothing is paid unless/);
    expect(words({ reads: reads(240n, 0n).slice(0, 1) })).toMatch(/^1 of 2 checks is in: 4 min late\./);
  });

  it("says why two checks that disagreed did not count", () => {
    const refused = { hash: "ab", at: t0, reads: [{ reporter: A, value: 121 }, { reporter: B, value: 60 }] };
    expect(words({ refusals: 1 }, { refused })).toBe("It was checked twice, separately, and the two times were 61 seconds apart. They have to be within a minute, so neither counted.");
    expect(words({ refusals: 1 }, {})).toMatch(/never agreed to within a minute/);
  });

  it("keeps the oracle's own terms out of it", () => {
    for (const w of [words({}), words({ status: "Final", reads: reads(0n, 0n) }), words({ status: "Disputed" }), words({}, {})]) expect(w).not.toMatch(/oracle|reporter|escrow|contract|refus|stale|outcome/i);
  });
});
