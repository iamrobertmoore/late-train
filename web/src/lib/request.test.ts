import { describe, expect, it } from "vitest";
import { parseRoute } from "../router";
import { fits, requestHash, wanted } from "./request";
import { ASKABLE, STATIONS } from "./stations";

const base = { to: "CABJWLZDZCNVOIXQELI73UOIPGADRNHN4YCDIPUQ7SYZBZ255HFKRVMY", amount: 2_000_000n, minutes: 10, what: "Table for two" };

describe("a request for a particular train", () => {
  const at = (d: number, h: number, min: number) => Date.UTC(2026, 11, d, h, min) / 1000;
  const NOON = at(29, 12, 0);

  it("offers only trains to the venue's station, due by its time", () => {
    const r = { at: "ECR", by: "19:30" };
    expect(fits(r, { toCrs: "ECR", dueAt: at(29, 19, 12) }, NOON)).toBe(true);
    expect(fits(r, { toCrs: "ECR", dueAt: at(29, 19, 30) }, NOON)).toBe(true);
    expect(fits(r, { toCrs: "ECR", dueAt: at(29, 19, 31) }, NOON)).toBe(false);
    expect(fits(r, { toCrs: "GTW", dueAt: at(29, 19, 12) }, NOON)).toBe(false);
    expect(fits(r, { dueAt: at(29, 19, 12) }, NOON)).toBe(false);
    expect(fits({}, { toCrs: "GTW", dueAt: at(30, 3, 0) }, NOON)).toBe(true);
  });

  it("reaches back over midnight, but not to the morning after", () => {
    expect(fits({ by: "00:30" }, { dueAt: at(29, 23, 50) }, NOON)).toBe(true);
    expect(fits({ by: "00:30" }, { dueAt: at(30, 0, 45) }, NOON)).toBe(false);
    expect(fits({ by: "19:30" }, { dueAt: at(30, 7, 29) }, NOON)).toBe(false);
  });

  it("with no day means the next time it is that time, never the same time a day later", () => {
    expect(fits({ by: "19:30" }, { dueAt: at(30, 19, 12) }, NOON)).toBe(false);
    expect(fits({ by: "19:30" }, { dueAt: at(30, 19, 12) }, at(29, 20, 0))).toBe(true);
  });

  it("with a day takes trains on that day only", () => {
    const r = { by: "19:30", on: "2026-12-30" };
    expect(fits(r, { dueAt: at(30, 19, 12) }, NOON)).toBe(true);
    expect(fits(r, { dueAt: at(29, 19, 12) }, NOON)).toBe(false);
    expect(fits({ on: "2026-12-30" }, { dueAt: at(30, 0, 5) }, NOON)).toBe(true);
    expect(fits({ on: "2026-12-30" }, { dueAt: at(29, 23, 55) }, NOON)).toBe(false);
    expect(fits({ by: "00:30", on: "2026-12-30" }, { dueAt: at(29, 23, 50) }, NOON)).toBe(true);
  });

  it("goes in the link and comes back out, whole", () => {
    const r = { ...base, at: "ECR", by: "19:30" };
    expect(parseRoute(requestHash(r))).toEqual({ name: "pay", request: r });
    const day = { ...r, on: "2026-12-30" };
    expect(parseRoute(requestHash(day))).toEqual({ name: "pay", request: day });
    expect(parseRoute(requestHash({ ...base, at: "ECR" }))).toEqual({ name: "pay", request: { ...base, at: "ECR" } });
  });

  it("drops the whole request when a limit is not one it knows, rather than offer any train", () => {
    const link = requestHash({ ...base, at: "ECR", by: "19:30" });
    expect(parseRoute(link.replace("at=ECR", "at=XXX"))).toEqual({ name: "pay" });
    expect(parseRoute(link.replace("at=ECR", "at=toString"))).toEqual({ name: "pay" });
    expect(parseRoute(link.replace("19%3A30", "25%3A30"))).toEqual({ name: "pay" });
    expect(parseRoute(`${link}&on=2026-02-31`)).toEqual({ name: "pay" });
    expect(parseRoute(`${link}&on=tomorrow`)).toEqual({ name: "pay" });
  });

  it("says it in words", () => {
    expect(wanted({ at: "ECR", by: "19:30" })).toBe("arriving at East Croydon by 19:30");
    expect(wanted({ by: "19:30" })).toBe("arriving by 19:30");
    expect(wanted({ at: "ECR", by: "19:30", on: "2026-12-30" })).toBe("arriving at East Croydon by 19:30 on Wed 30 Dec");
    expect(wanted({})).toBe("");
  });

  it("asks only for stations that have a name", () => {
    expect(ASKABLE.filter((c) => !STATIONS[c])).toEqual([]);
  });
});
