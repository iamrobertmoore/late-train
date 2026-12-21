import { describe, expect, it } from "vitest";
import { cursorLedger, emptyIndex, indexEvent } from "./events";

describe("event index", () => {
  it("records the check market's transactions as testnet returned them", () => {
    const ix = emptyIndex();
    const closedAt = "2026-12-21T15:30:27Z";
    indexEvent(ix, { txHash: "3558", closedAt, topic: ["listed", 0n], value: { price_late_bps: 5250n, price_on_bps: 5250n } });
    indexEvent(ix, {
      txHash: "bf8d",
      closedAt,
      topic: ["backed", 0n],
      value: { payout: 19_047_619n, side: ["Late"], stake: 10_000_000n, who: "GCYE" },
    });
    indexEvent(ix, { txHash: "1654", closedAt, topic: ["settled", 0n], value: { outcome: 365n, pool_result: -9_047_619n, status: ["SettledLate"] } });
    indexEvent(ix, { txHash: "6d0e", closedAt, topic: ["liquidity", "GA4J"], value: { amount: 100_000_000n, shares: 100_000_000n } });
    indexEvent(ix, { txHash: "zzzz", closedAt, topic: ["something_else"], value: {} });

    expect(ix.listed.get(0)).toBe("3558");
    expect(ix.backed.get(0)).toEqual([
      { hash: "bf8d", at: Date.UTC(2026, 11, 21, 15, 30, 27) / 1000, who: "GCYE", side: "late", stake: 10_000_000n, payout: 19_047_619n },
    ]);
    expect(ix.settled.get(0)).toMatchObject({ hash: "1654", poolResult: -9_047_619n });
    expect(ix.liquidity).toHaveLength(1);
    expect(ix.liquidity[0]).toMatchObject({ who: "GA4J", amount: 100_000_000n });
  });

  it("does not count the same transaction twice", () => {
    const ix = emptyIndex();
    const e = { txHash: "a", closedAt: "2026-12-21T15:30:27Z", topic: ["backed", 1n], value: { side: ["OnTime"], stake: 1n, payout: 2n, who: "G" } };
    indexEvent(ix, e);
    indexEvent(ix, e);
    expect(ix.backed.get(1)).toHaveLength(1);
    expect(ix.backed.get(1)![0]!.side).toBe("ontime");
  });

  it("reads the ledger out of a cursor", () => {
    expect(cursorLedger("0027353693225484287-4294967295")).toBe(6368777);
  });
});
