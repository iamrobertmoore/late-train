import { describe, expect, it } from "vitest";
import { parseRoute } from "./router";

describe("routes", () => {
  it("reads the hash", () => {
    expect(parseRoute("")).toEqual({ name: "board" });
    expect(parseRoute("#/")).toEqual({ name: "board" });
    expect(parseRoute("#/pool")).toEqual({ name: "pool" });
    expect(parseRoute("#/record")).toEqual({ name: "record" });
    expect(parseRoute("#/fool")).toEqual({ name: "fool" });
    expect(parseRoute("#/market/3")).toEqual({ name: "market", id: 3, side: undefined });
    expect(parseRoute("#/market/12?side=ontime")).toEqual({ name: "market", id: 12, side: "ontime" });
    expect(parseRoute("#/market/12?side=sideways")).toEqual({ name: "market", id: 12, side: undefined });
    expect(parseRoute("#/nowhere")).toEqual({ name: "board" });
  });

  it("opens the replay directly, with an optional start time and speed", () => {
    expect(parseRoute("#/replay")).toEqual({ name: "replay" });
    expect(parseRoute("#/replay?at=16:05&speed=60")).toEqual({ name: "replay", at: "16:05", speed: 60 });
    expect(parseRoute("#/replay?speed=7")).toEqual({ name: "replay" });
    expect(parseRoute("#/replay/market/4")).toEqual({ name: "replay-market", id: 4 });
    expect(parseRoute("#/replay/market/2?at=16:20:30&speed=1")).toEqual({ name: "replay-market", id: 2, at: "16:20:30", speed: 1 });
  });
});
