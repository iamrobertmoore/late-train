import { describe, expect, it } from "vitest";
import { reachesHistory } from "./store";

const now = 1_800_000_000;
const m = (status: "Open" | "SettledLate" | "Void", hoursAgo: number) => ({ status, closesAt: now - hoursAgo * 3600 });

describe("how far back the board reads", () => {
  it("stops at a batch where everything settled long ago", () => {
    expect(reachesHistory([m("SettledLate", 9), m("Void", 20)], now)).toBe(true);
  });
  it("keeps going while anything is open or recent, or nothing came back", () => {
    expect(reachesHistory([m("SettledLate", 9), m("Open", 9)], now)).toBe(false);
    expect(reachesHistory([m("SettledLate", 2), m("SettledLate", 9)], now)).toBe(false);
    expect(reachesHistory([], now)).toBe(false);
  });
});
