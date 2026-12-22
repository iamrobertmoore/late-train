import { describe, expect, it } from "vitest";
import { balanceChange } from "./balance";

describe("a balance read between actions", () => {
  it("shows a payout that arrived while the page was open", () => {
    expect(balanceChange({ status: "ready", usdc: 1_000_000n }, 4_652_300n)).toEqual({ status: "ready", usdc: 4_652_300n });
  });
  it("brings back an account whose last cent was staked, once it wins", () => {
    expect(balanceChange({ status: "needs-usdc", usdc: 0n }, 3_652_300n)).toEqual({ status: "ready", usdc: 3_652_300n });
  });
  it("keeps an account usable when it stakes everything", () => {
    expect(balanceChange({ status: "ready", usdc: 1_000_000n }, 0n)).toEqual({ status: "ready", usdc: 0n });
  });
  it("changes nothing when the balance is the same, unknown, or the account is still being made", () => {
    expect(balanceChange({ status: "ready", usdc: 5n }, 5n)).toBeUndefined();
    expect(balanceChange({ status: "needs-usdc" }, 5n)).toBeUndefined();
    expect(balanceChange({ status: "working", usdc: 0n }, 5n)).toBeUndefined();
    expect(balanceChange({ status: "creating", usdc: 0n }, 5n)).toBeUndefined();
    expect(balanceChange(undefined, 5n)).toBeUndefined();
  });
});
