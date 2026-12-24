import { describe, expect, it } from "vitest";
import { checkWhat, requestHash } from "./lib/request";
import { parseRoute } from "./router";

describe("pay on arrival routes", () => {
  it("reads the pay screen, with or without a train", () => {
    expect(parseRoute("#/pay")).toEqual({ name: "pay" });
    expect(parseRoute("#/pay?market=13")).toEqual({ name: "pay", market: 13 });
    expect(parseRoute("#/pay?market=x")).toEqual({ name: "pay" });
  });

  it("reads a deposit request, and only a whole one", () => {
    const to = "CABJWLZDZCNVOIXQELI73UOIPGADRNHN4YCDIPUQ7SYZBZ255HFKRVMY";
    const link = requestHash({ to, amount: 2_500_000n, minutes: 15, what: "Table & wine, 7pm" });
    expect(parseRoute(link)).toEqual({ name: "pay", request: { to, amount: 2_500_000n, minutes: 15, what: "Table & wine, 7pm" } });
    expect(parseRoute(link.replace("to=C", "to=X"))).toEqual({ name: "pay" });
    expect(parseRoute(link.replace("0.25", "-1"))).toEqual({ name: "pay" });
    expect(parseRoute("#/ask")).toEqual({ name: "ask" });
  });

  it("keeps a request's words to one short line", () => {
    expect(checkWhat("  Table\n\u202Efor two ")).toEqual({ ok: true, value: "Table for two" });
    expect(checkWhat(" ").ok).toBe(false);
    expect(checkWhat("x".repeat(41)).ok).toBe(false);
  });

  it("reads a deal page", () => {
    expect(parseRoute("#/pay/0")).toEqual({ name: "deal", id: 0 });
    expect(parseRoute("#/pay/42")).toEqual({ name: "deal", id: 42 });
    expect(parseRoute("#/pay/abc")).toEqual({ name: "board" });
  });
});
