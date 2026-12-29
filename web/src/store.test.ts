import { describe, expect, it } from "vitest";
import { needsOracle, reachesHistory } from "./store";

const now = 1_800_000_000;
const m = (status: "Open" | "SettledLate" | "Void", hoursAgo: number) => ({ status, closesAt: now - hoursAgo * 3600 });

describe("how far back the board reads", () => {
  it("stops at a batch where everything settled long ago", () => {
    expect(reachesHistory([m("SettledLate", 34), m("Void", 40)], now)).toBe(true);
  });
  it("keeps going while anything is open or recent, or nothing came back", () => {
    expect(reachesHistory([m("SettledLate", 34), m("Open", 34)], now)).toBe(false);
    expect(reachesHistory([m("SettledLate", 32), m("SettledLate", 40)], now)).toBe(false);
    expect(reachesHistory([], now)).toBe(false);
  });
});

describe("which oracle events to read again", () => {
  const settled = { status: "SettledLate" as const, closesAt: 1000 };
  it("reads a market's event once more when it has just settled", () => {
    expect(needsOracle(settled, "Open", true, false, 2000)).toBe(true);
    expect(needsOracle(settled, "SettledLate", true, false, 2000)).toBe(false);
    expect(needsOracle(settled, undefined, false, false, 2000)).toBe(true);
  });
  it("reads an open one from two minutes before it closes, or while it is on screen", () => {
    const open = { status: "Open" as const, closesAt: 1000 };
    expect(needsOracle(open, "Open", true, false, 879)).toBe(false);
    expect(needsOracle(open, "Open", true, false, 880)).toBe(true);
    expect(needsOracle(open, "Open", true, true, 0)).toBe(true);
  });
});
