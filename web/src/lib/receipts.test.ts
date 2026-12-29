import { describe, expect, it } from "vitest";
import { decodeReceipts, encodeReceipts, mergeReceipts, type Receipts } from "./receipts";

const contracts = { escrow: "E", escrowV1: "E1", market: "M", oracle: "O" };
const stake = (hash: string, at: number) => ({ hash, at, who: "GA", side: "late" as const, stake: 1_000_000n, payout: 4_000_000n });
const base = (over: Partial<Receipts> = {}): Receipts => ({ version: 1, contracts, asOf: 100, ledger: 10, deals: {}, markets: {}, refused: {}, ...over });

describe("receipts", () => {
  it("survives the file, amounts included", () => {
    const r = base({ markets: { 4: { listed: "l", settled: { hash: "s", at: 5, poolResult: -3n }, backed: [stake("b", 4)] } } });
    expect(decodeReceipts(encodeReceipts(r), contracts)).toEqual(r);
  });

  it("refuses a file for other contracts, or one that is not a file at all", () => {
    expect(decodeReceipts(encodeReceipts(base()), { ...contracts, escrow: "X" })).toBeUndefined();
    expect(decodeReceipts("<!doctype html>", contracts)).toBeUndefined();
    expect(decodeReceipts("null", contracts)).toBeUndefined();
  });

  it("keeps what an earlier count found once the chain's events have expired", () => {
    const lock = { hash: "lock", at: 1 };
    const release = { hash: "rel", at: 2, to: "GA" };
    const pair = { hash: "r", at: 3, reads: [{ reporter: "GA", value: 360 }, { reporter: "GB", value: 421 }] };
    const prev = base({ deals: { 0: { lock, release }, 1: { lock } }, markets: { 4: { listed: "l", backed: [stake("b", 4)] } }, refused: { aa: pair } });
    const next = base({ asOf: 200, ledger: 20, deals: { 1: { release } }, markets: { 4: { settled: { hash: "s", at: 9, poolResult: 1n }, backed: [stake("b", 4), stake("c", 6)] } } });
    const m = mergeReceipts(prev, next);
    expect(m.deals).toEqual({ 0: { lock, release }, 1: { lock, release } });
    expect(m.markets[4]).toMatchObject({ listed: "l", settled: { hash: "s" } });
    expect(m.markets[4]!.backed.map((b) => b.hash)).toEqual(["b", "c"]);
    expect(m.refused.aa).toEqual(pair);
    expect(m.ledger).toBe(20);
  });

  it("keeps which train each deposit was riding on, and reads files from before that was written down", () => {
    const old = base({ trains: { aa: 4, bb: 5 } });
    expect(mergeReceipts(old, base({ trains: { cc: 9 } })).trains).toEqual({ aa: 4, bb: 5, cc: 9 });
    expect(mergeReceipts(base(), base({ trains: { cc: 9 } })).trains).toEqual({ cc: 9 });
    expect(decodeReceipts(encodeReceipts(base()), contracts)!.trains).toBeUndefined();
  });
});
