import { describe, expect, it } from "vitest";
import { parseRoute } from "./router";

describe("routes", () => {
  it("reads the hash", () => {
    expect(parseRoute("")).toEqual({ name: "board" });
    expect(parseRoute("#/")).toEqual({ name: "board" });
    expect(parseRoute("#/pool")).toEqual({ name: "pool" });
    expect(parseRoute("#/market/3")).toEqual({ name: "market", id: 3, side: undefined });
    expect(parseRoute("#/market/12?side=ontime")).toEqual({ name: "market", id: 12, side: "ontime" });
    expect(parseRoute("#/market/12?side=sideways")).toEqual({ name: "market", id: 12, side: undefined });
    expect(parseRoute("#/nowhere")).toEqual({ name: "board" });
  });
});
