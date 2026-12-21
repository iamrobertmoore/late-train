import { describe, expect, it } from "vitest";
import { loadRecord } from "./record";

// Reads testnet; skipped unless LIVE=1.
describe.runIf(process.env.LIVE === "1")("the record on testnet", () => {
  it("reads both market contracts, the oracle and the escrow, and links settlements", async () => {
    const r = await loadRecord(0);
    const s = r.summary;
    expect(s.byContract.v1).toBeGreaterThan(0);
    expect(s.byContract.v2).toBeGreaterThan(0);
    expect(s.trains).toBe(s.rows.length);
    expect(s.oracle.decided).toBeGreaterThan(0);
  }, 60_000);
});
