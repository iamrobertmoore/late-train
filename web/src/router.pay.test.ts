import { describe, expect, it } from "vitest";
import { parseRoute } from "./router";

describe("pay on arrival routes", () => {
  it("reads the pay screen, with or without a train", () => {
    expect(parseRoute("#/pay")).toEqual({ name: "pay" });
    expect(parseRoute("#/pay?market=13")).toEqual({ name: "pay", market: 13 });
    expect(parseRoute("#/pay?market=x")).toEqual({ name: "pay" });
  });

  it("reads a deal page", () => {
    expect(parseRoute("#/pay/0")).toEqual({ name: "deal", id: 0 });
    expect(parseRoute("#/pay/42")).toEqual({ name: "deal", id: 42 });
    expect(parseRoute("#/pay/abc")).toEqual({ name: "board" });
  });
});
