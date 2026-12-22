import { describe, expect, it } from "vitest";
import { Address, scValToNative } from "@stellar/stellar-sdk";
import { CONTRACTS } from "../config";
import { chunks, storageKey, u64 } from "./ledger";

describe("reading contract storage", () => {
  it("builds the key the contract stores a market under", () => {
    const d = storageKey(CONTRACTS.market, "Market", u64(7)).contractData();
    expect(Address.fromScAddress(d.contract()).toString()).toBe(CONTRACTS.market);
    expect(scValToNative(d.key())).toEqual(["Market", 7n]);
    expect(d.durability().name).toBe("persistent");
  });
  it("splits a long list into full batches and a remainder, in order", () => {
    expect(chunks([1, 2, 3, 4, 5], 2)).toEqual([[1, 2], [3, 4], [5]]);
    expect(chunks([], 2)).toEqual([]);
  });
});
