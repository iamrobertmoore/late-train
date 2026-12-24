import { nativeToScVal } from "@stellar/stellar-sdk";
import { describe, expect, it } from "vitest";
import { CONTRACTS, FIRST_DEAL, escrowOf } from "../config";
import { dealKey, toDealRecord } from "./escrow";
import { storageKey, u64 } from "./ledger";

const G = "GABCR2J27XZRA7BBBSFIFKFWA56XBFL5BXTWHIGDFY3V4WM7WIWOK3A2";

describe("reading a deal", () => {
  const stored = (extra: Record<string, bigint> = {}) =>
    nativeToScVal({ amount: 2_000_000n, event: new Uint8Array(32).fill(171), max_delay: 600n, oracle: CONTRACTS.oracle, recipient: G, released: false, sender: G, token: CONTRACTS.usdc, ...extra });

  it("takes the earliest deals from the first escrow and the rest from the one in use", () => {
    expect(escrowOf(FIRST_DEAL - 1)).toBe(CONTRACTS.escrowV1);
    expect(escrowOf(FIRST_DEAL)).toBe(CONTRACTS.escrow);
    expect(dealKey(FIRST_DEAL).toXDR("base64")).toBe(storageKey(CONTRACTS.escrow, "Deal", u64(FIRST_DEAL)).toXDR("base64"));
  });

  it("decodes both versions; only the newer one has a refund time", () => {
    const old = toDealRecord(2, stored());
    expect(old).toEqual({ id: 2, sender: G, recipient: G, token: CONTRACTS.usdc, amount: 2_000_000n, oracle: CONTRACTS.oracle, event: "ab".repeat(32), maxDelay: 600, released: false });
    expect(toDealRecord(7, stored({ refund_at: 1_766_300_000n }))).toEqual({ ...old, id: 7, refundAt: 1_766_300_000 });
  });
});
