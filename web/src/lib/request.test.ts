import { describe, expect, it } from "vitest";
import { parseRoute } from "../router";
import { fits, requestHash, wanted } from "./request";
import { ASKABLE, STATIONS } from "./stations";

const base = { to: "CABJWLZDZCNVOIXQELI73UOIPGADRNHN4YCDIPUQ7SYZBZ255HFKRVMY", amount: 2_000_000n, minutes: 10, what: "Table for two" };

describe("a request for a particular train", () => {
  it("offers only trains to the venue's station, due by its time", () => {
    const r = { at: "ECR", by: "19:30" };
    expect(fits(r, { toCrs: "ECR", due: "19:12" })).toBe(true);
    expect(fits(r, { toCrs: "ECR", due: "19:30" })).toBe(true);
    expect(fits(r, { toCrs: "ECR", due: "19:31" })).toBe(false);
    expect(fits(r, { toCrs: "GTW", due: "19:12" })).toBe(false);
    expect(fits(r, { due: "19:12" })).toBe(false);
    expect(fits({}, { toCrs: "GTW", due: "03:00" })).toBe(true);
  });

  it("reaches back over midnight, but not to the morning after", () => {
    expect(fits({ by: "00:30" }, { due: "23:50" })).toBe(true);
    expect(fits({ by: "00:30" }, { due: "00:45" })).toBe(false);
    expect(fits({ by: "19:30" }, { due: "07:29" })).toBe(false);
  });

  it("goes in the link and comes back out, whole", () => {
    const r = { ...base, at: "ECR", by: "19:30" };
    expect(parseRoute(requestHash(r))).toEqual({ name: "pay", request: r });
    expect(parseRoute(requestHash({ ...base, at: "ECR" }))).toEqual({ name: "pay", request: { ...base, at: "ECR" } });
  });

  it("drops the whole request when a limit is not one it knows, rather than offer any train", () => {
    const link = requestHash({ ...base, at: "ECR", by: "19:30" });
    expect(parseRoute(link.replace("at=ECR", "at=XXX"))).toEqual({ name: "pay" });
    expect(parseRoute(link.replace("at=ECR", "at=toString"))).toEqual({ name: "pay" });
    expect(parseRoute(link.replace("19%3A30", "25%3A30"))).toEqual({ name: "pay" });
  });

  it("says it in words", () => {
    expect(wanted({ at: "ECR", by: "19:30" })).toBe("arriving at East Croydon by 19:30");
    expect(wanted({ by: "19:30" })).toBe("arriving by 19:30");
    expect(wanted({})).toBe("");
  });

  it("asks only for stations that have a name", () => {
    expect(ASKABLE.filter((c) => !STATIONS[c])).toEqual([]);
  });
});
