import { describe, expect, it } from "vitest";
import { wantsReplay } from "./board";

const at = (iso: string) => Date.parse(iso) / 1000;

describe("when the board plays the replay", () => {
  it("never while a live market is open", () => {
    expect(wantsReplay({ loaded: true }, 1, at("2026-12-21T16:00:00Z"))).toBe(false);
    expect(wantsReplay({ loaded: true }, 2, at("2026-12-25T12:00:00Z"))).toBe(false);
  });

  it("when the board has loaded and nothing live is listed", () => {
    expect(wantsReplay({ loaded: true }, 0, at("2026-12-21T23:30:00Z"))).toBe(true);
    expect(wantsReplay({ loaded: false }, 0, at("2026-12-21T23:30:00Z"))).toBe(false);
  });

  it("on Christmas Day straight away, and when testnet cannot be read", () => {
    expect(wantsReplay({ loaded: false }, 0, at("2026-12-25T09:00:00Z"))).toBe(true);
    expect(wantsReplay({ loaded: false, error: "timeout" }, 0, at("2026-12-22T09:00:00Z"))).toBe(true);
  });
});
