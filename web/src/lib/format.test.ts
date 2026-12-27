import { describe, expect, it } from "vitest";
import { ago, dayLabel, delay, fromLondon, hhmm, hhmmss, parseUsdc, payout, price, priceColumn, priceExact, shortId, usd, usdcExact } from "./format";

describe("usd", () => {
  it("rounds token units half up to the cent", () => {
    expect(usd(19_047_619n)).toBe("$1.90");
    expect(usd(90_952_381n)).toBe("$9.10");
    expect(usd(150_000n)).toBe("$0.02");
    expect(usd(149_999n)).toBe("$0.01");
    expect(usd(0n)).toBe("$0.00");
  });
  it("groups thousands", () => {
    expect(usd(182_400_000_000n)).toBe("$18,240.00");
  });
  it("signs results when asked, and always marks a loss", () => {
    expect(usd(-9_047_619n)).toBe("\u2212$0.90");
    expect(usd(9_047_619n, { sign: true })).toBe("+$0.90");
    expect(usd(0n, { sign: true })).toBe("$0.00");
  });

  it("shows an amount under a cent exactly instead of as nothing", () => {
    expect(usd(10_000n)).toBe("$0.001");
    expect(usd(1n)).toBe("$0.0000001");
    expect(usd(-10_000n)).toBe("\u2212$0.001");
    expect(usd(100_000n)).toBe("$0.01");
  });
});

describe("usdcExact and parseUsdc", () => {
  it("prints all seven decimals that matter", () => {
    expect(usdcExact(19_047_619n)).toBe("1.9047619");
    expect(usdcExact(10_000_000n)).toBe("1");
    expect(usdcExact(-5_000_000n)).toBe("-0.5");
  });
  it("parses what people type", () => {
    expect(parseUsdc("1")).toBe(10_000_000n);
    expect(parseUsdc("$0.25")).toBe(2_500_000n);
    expect(parseUsdc(" 1.5 ")).toBe(15_000_000n);
    expect(parseUsdc(".5")).toBe(5_000_000n);
  });
  it("refuses what is not an amount", () => {
    expect(parseUsdc("")).toBeNull();
    expect(parseUsdc("abc")).toBeNull();
    expect(parseUsdc("1.12345678")).toBeNull();
    expect(parseUsdc("-1")).toBeNull();
  });
});

describe("prices and payouts", () => {
  it("shows a price per $1 paid out in cents", () => {
    expect(price(5250n)).toBe("$0.53");
    expect(price(6200n)).toBe("$0.62");
    expect(price(200n)).toBe("$0.02");
    expect(priceExact(5250n)).toBe("$0.525");
    expect(priceExact(6200n)).toBe("$0.62");
    expect(priceExact(9800n)).toBe("$0.98");
    expect(priceColumn(3340n)).toBe("$0.3340");
    expect(priceColumn(10_000n)).toBe("$1.0000");
  });
  it("pays exactly what the contract pays", () => {
    // README: backed late, 1 USDC at 0.525, pays 1.9047619
    expect(payout(10_000_000n, 5250n)).toBe(19_047_619n);
    expect(payout(10_000_000n, 0n)).toBe(0n);
  });
});

describe("times", () => {
  // 21 Dec 2026 15:30:27 UTC, the check market's settlement
  const t = Date.UTC(2026, 11, 21, 15, 30, 27) / 1000;
  it("shows UK time in winter (GMT)", () => {
    expect(hhmm(t)).toBe("15:30");
    expect(hhmmss(t)).toBe("15:30:27");
    expect(dayLabel(t)).toBe("Mon 21 Dec");
  });
  it("shows UK time in summer (BST)", () => {
    expect(hhmm(Date.UTC(2026, 6, 1, 12, 0) / 1000)).toBe("13:00");
  });
  it("turns UK wall-clock time back into a moment", () => {
    expect(fromLondon(2026, 12, 21, 15, 57)).toBe(Date.UTC(2026, 11, 21, 15, 57) / 1000);
    expect(fromLondon(2026, 7, 1, 13, 0)).toBe(Date.UTC(2026, 6, 1, 12, 0) / 1000);
  });
});

describe("delays and ids", () => {
  it("says a delay the way people do", () => {
    expect(delay(365)).toBe("6 min 5 s late");
    expect(delay(300)).toBe("5 min late");
    expect(delay(-40)).toBe("40 s early");
    expect(delay(0)).toBe("on the minute");
  });
  it("says how long ago", () => {
    expect(ago(9)).toBe("9 s ago");
    expect(ago(125)).toBe("2 min ago");
    expect(ago(7300)).toBe("2 h ago");
  });
  it("shortens ids", () => {
    expect(shortId("GABCR2J27XZRA7BBBSFIFKFWA56XBFL5BXTWHIGDFY3V4WM7WIWOK3A2")).toBe("GABC…K3A2");
    expect(shortId("abc")).toBe("abc");
  });
});
