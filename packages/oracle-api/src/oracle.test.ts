import { describe, expect, it } from "vitest";
import { answer, eventIdOf, parseLateAfter, parseQuery, VOID, type Lookup } from "./oracle.js";

function lookupOf(outcome: { value: bigint; timestamp: bigint } | null, status = "Final"): Lookup {
  return { byId: async () => ({ subject: "gb-rail:arr:1:KGX", status, reads: 2, refusals: 1, outcome }) };
}
const id = eventIdOf("gb-rail:arr:1:KGX");

describe("query parsing", () => {
  it("takes a subject and hashes it to the contract's event id", () => {
    const q = parseQuery({ subject: "check:market:2026-12-21:1" });
    expect("id" in q && q.id.toString("hex")).toBe("af55862dfc8f11837bd9fa724ea1e960fa8405243caad1da6a6a1022b036dc69");
  });
  it("takes an event id in hex, with or without 0x", () => {
    const hex = "AF55862DFC8F11837BD9FA724EA1E960FA8405243CAAD1DA6A6A1022B036DC69";
    expect("id" in parseQuery({ event: hex })).toBe(true);
    expect("id" in parseQuery({ event: "0x" + hex })).toBe(true);
  });
  it("refuses empty, malformed and oversized input", () => {
    expect(parseQuery({})).toHaveProperty("error");
    expect(parseQuery({ event: "abc" })).toHaveProperty("error");
    expect(parseQuery({ subject: "has space" })).toHaveProperty("error");
    expect(parseQuery({ subject: "x".repeat(257) })).toHaveProperty("error");
  });
  it("reads late_after, defaulting to five minutes", () => {
    expect(parseLateAfter(undefined)).toBe(300);
    expect(parseLateAfter("600")).toBe(600);
    expect(parseLateAfter("-1")).toHaveProperty("error");
    expect(parseLateAfter("1.5")).toHaveProperty("error");
  });
});

describe("answers", () => {
  it("late", async () => {
    const a = await answer(lookupOf({ value: 365n, timestamp: 1797867022n }), "C", id, 300);
    expect(a).toMatchObject({ final: true, late: true, delay_seconds: 365, cancelled: false, final_at: "2026-12-21T15:30:22.000Z", reads: 2, refusals: 1 });
  });
  it("on time, and the line can move", async () => {
    expect(await answer(lookupOf({ value: 299n, timestamp: 0n }), "C", id, 300)).toMatchObject({ late: false });
    expect(await answer(lookupOf({ value: 299n, timestamp: 0n }), "C", id, 120)).toMatchObject({ late: true, late_after_seconds: 120 });
  });
  it("early arrivals are on time", async () => {
    expect(await answer(lookupOf({ value: -45n, timestamp: 0n }), "C", id, 300)).toMatchObject({ late: false, delay_seconds: -45, answer: "arrived 45 s early" });
  });
  it("a cancelled train is neither", async () => {
    expect(await answer(lookupOf({ value: VOID, timestamp: 0n }), "C", id, 300)).toMatchObject({ cancelled: true, late: null, delay_seconds: null });
  });
  it("not final yet", async () => {
    expect(await answer(lookupOf(null, "Open"), "C", id, 300)).toMatchObject({ final: false, late: null, answer: "not final yet (oracle status Open)" });
  });
  it("unknown event", async () => {
    expect(await answer({ byId: async () => null }, "C", id, 300)).toBeNull();
  });
});
