/** What a fresh USDC read does to an account that is already set up. */
export interface Held {
  status: string;
  usdc?: bigint;
}

/**
 * The new balance to show, or undefined when there is nothing to change. Payouts arrive without the page asking,
 * so this runs on every poll: it must never disturb an account that is still being made, and an account that has
 * staked its last cent stays usable instead of dropping back to "needs USDC" in the middle of a stake.
 */
export function balanceChange(held: Held | undefined, usdc: bigint): { status: "ready"; usdc: bigint } | undefined {
  if (!held || held.usdc === undefined || held.usdc === usdc) return undefined;
  if (held.status !== "ready" && held.status !== "needs-usdc") return undefined;
  if (held.status === "needs-usdc" && usdc === 0n) return undefined;
  return { status: "ready", usdc };
}
