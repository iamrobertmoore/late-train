import { describe, expect, it } from "vitest";
import { Keypair } from "@stellar/stellar-sdk";
import { ALICE_SECRET, NOW, cfg, fakeChain, market, oracleEvent } from "./fake.test-helpers.js";
import { describeDelay, eventIdOf, parseUsdc, usdc, VOID } from "./format.js";
import * as t from "./tools.js";

const KGX = eventIdOf("gb-rail:arr:202612218840589:KGX").toString("hex");

describe("format", () => {
  it("writes and reads 7-decimal USDC", () => {
    expect(usdc(19_047_619n)).toBe("1.9047619");
    expect(usdc(10_000_000n)).toBe("1");
    expect(usdc(-5_000_000n)).toBe("-0.5");
    expect(parseUsdc("0.1")).toBe(1_000_000n);
    expect(parseUsdc(1)).toBe(10_000_000n);
    expect(parseUsdc("0.0000001")).toBe(1n);
  });

  it("rejects amounts that are not plain USDC", () => {
    for (const bad of ["-1", "1e3", "0.00000001", "", "abc", "1.2.3"]) expect(() => parseUsdc(bad)).toThrow();
  });

  it("computes the event id the contract computes (SHA-256 of the subject)", () => {
    // Same subject and id as the check market on testnet.
    expect(eventIdOf("check:market:2026-12-21:1").toString("hex")).toBe("af55862dfc8f11837bd9fa724ea1e960fa8405243caad1da6a6a1022b036dc69");
  });

  it("describes delays, early arrivals and cancellations", () => {
    expect(describeDelay(365n).text).toBe("arrived 6 min 5 s late");
    expect(describeDelay(-40n).text).toBe("arrived 40 s early");
    expect(describeDelay(VOID).cancelled).toBe(true);
  });
});

describe("read tools", () => {
  it("lists markets newest first with prices and an open flag", async () => {
    const c = fakeChain();
    c.markets.push(market({ label: "second", closes_at: BigInt(NOW - 1) }));
    const r = await t.listMarkets(c, {}, NOW);
    expect(r.market_count).toBe(2);
    expect(r.markets[0].label).toBe("second");
    expect(r.markets[0].status).toBe("Closed");
    expect(r.markets[1]).toMatchObject({ id: 0, open_for_backing: true, price_late: 0.315, price_on_time: 0.735, pays_per_usdc_late: "3.1746031" });
  });

  it("filters to open markets and honours the limit", async () => {
    const c = fakeChain();
    c.markets.push(market({ status: { tag: "SettledLate", values: undefined }, outcome: 400n }));
    c.markets.push(market());
    expect((await t.listMarkets(c, { open_only: true }, NOW)).markets.map((m) => m.id)).toEqual([2, 0]);
    expect((await t.listMarkets(c, { limit: 1 }, NOW)).markets).toHaveLength(1);
  });

  it("shows a market's reads, whether they agree, and its refusals", async () => {
    const c = fakeChain();
    c.events.set(
      KGX,
      oracleEvent({
        refusals: 1,
        reads: [
          ["GA", { value: 372n, observed_at: BigInt(NOW - 30) }],
          ["GB", { value: 365n, observed_at: BigInt(NOW - 20) }],
        ] as never,
      }),
    );
    const r = await t.marketDetail(c, 0, NOW);
    expect(r.oracle?.reads).toHaveLength(2);
    expect(r.oracle?.agreement).toMatchObject({ fresh_reads: 2, agree: true, spread_seconds: 7 });
    expect(r.oracle?.refusals_recent).toEqual([expect.objectContaining({ reason: "RefusedStale" })]);
  });

  it("judges agreement the way the oracle does: stale reads drop out, spread over tolerance disagrees", () => {
    const now = BigInt(NOW);
    expect(t.agreement([{ value: 300n, observed_at: now - 10n }, { value: 400n, observed_at: now - 10n }], 60n, 180n, now).agree).toBe(false);
    expect(t.agreement([{ value: 300n, observed_at: now - 500n }], 60n, 180n, now).fresh_reads).toBe(0);
    expect(t.agreement([], 60n, 180n, now).agree).toBeNull();
  });

  it("reads the pool and one provider's share", async () => {
    const r = await t.pool(fakeChain(), "GA");
    expect(r).toMatchObject({ value_usdc: "9.0952381", reserved_usdc: "1.9047619", held_usdc: "11", margin: 0.05, max_loss_per_market: 0.1 });
    expect(r.account).toMatchObject({ shares: "50000000", worth_usdc: "4.547619" });
  });

  it("finds an outcome by subject or by event id, and says when it is unknown", async () => {
    const c = fakeChain();
    c.outcomes.set(KGX, { value: 420n, timestamp: BigInt(NOW) });
    const bySubject = await t.oracleOutcome(c, { subject: "gb-rail:arr:202612218840589:KGX" });
    expect(bySubject).toMatchObject({ known: true, final: true, late_5_min_or_more: true, outcome: { delay_seconds: 420 } });
    expect(await t.oracleOutcome(c, { event_id: KGX })).toEqual(bySubject);
    expect(await t.oracleOutcome(c, { subject: "gb-rail:arr:1:XXX" })).toMatchObject({ known: false });
    await expect(t.oracleOutcome(c, {})).rejects.toThrow(/subject/);
    await expect(t.oracleOutcome(c, { event_id: "zz" })).rejects.toThrow(/64 hex/);
  });

  it("treats a cancelled train as neither late nor on time", async () => {
    const c = fakeChain();
    c.outcomes.set(KGX, { value: VOID, timestamp: BigInt(NOW) });
    expect(await t.oracleOutcome(c, { event_id: KGX })).toMatchObject({ late_5_min_or_more: null, outcome: { cancelled: true } });
  });

  it("quotes a route from its record", async () => {
    expect(await t.quote(fakeChain(), "EDB-KGX")).toMatchObject({ record: { late: 4, total: 18 }, price_late: 0.315, pays_per_usdc_on_time: "1.3605442" });
  });
});

describe("back", () => {
  const input = { market: 0, side: "late" as const, stake_usdc: "0.5" };

  it("refuses anything but testnet, before reading the key", () => {
    const pub = { ...cfg, networkPassphrase: "Public Global Stellar Network ; September 2015" };
    expect(() => t.checkBack(pub, ALICE_SECRET, input)).toThrow(/testnet only/);
  });

  it("needs a valid secret", () => {
    expect(() => t.checkBack(cfg, undefined, input)).toThrow(/LATE_TRAIN_SECRET/);
    expect(() => t.checkBack(cfg, "SNOTAKEY", input)).toThrow(/not a valid/);
  });

  it("caps the stake at 1 USDC", () => {
    expect(() => t.checkBack(cfg, ALICE_SECRET, { ...input, stake_usdc: "1.0000001" })).toThrow(/capped at 1 USDC/);
    expect(t.checkBack(cfg, ALICE_SECRET, { ...input, stake_usdc: 1 }).stake).toBe(10_000_000n);
    expect(() => t.checkBack(cfg, ALICE_SECRET, { ...input, stake_usdc: "0" })).toThrow(/more than 0/);
  });

  it("checks the side and market id", () => {
    expect(() => t.checkBack(cfg, ALICE_SECRET, { ...input, side: "maybe" as never })).toThrow(/side/);
    expect(() => t.checkBack(cfg, ALICE_SECRET, { ...input, market: -1 })).toThrow(/market/);
  });

  it("dry run simulates and sends nothing", async () => {
    const c = fakeChain();
    const r = await t.back(c, cfg, ALICE_SECRET, { ...input, dry_run: true }, NOW);
    expect(r).toMatchObject({ dry_run: true, stake_usdc: "0.5", price: 0.315, pays_if_right_usdc: "1.5873015", from: Keypair.fromSecret(ALICE_SECRET).publicKey() });
    expect(c.calls).toEqual(["simulate:Late:5000000"]);
  });

  it("sends a stake and returns the transaction", async () => {
    const c = fakeChain();
    const r = await t.back(c, cfg, ALICE_SECRET, { ...input, side: "on_time" }, NOW);
    expect(c.calls).toEqual(["simulate:OnTime:5000000", "back:OnTime:5000000"]);
    expect(r).toMatchObject({ dry_run: false, tx: "f00d", explorer: "https://stellar.expert/explorer/testnet/tx/f00d" });
  });

  it("refuses a closed or settled market, a stake under the minimum, and a short balance", async () => {
    const c = fakeChain();
    c.markets.push(market({ closes_at: BigInt(NOW - 1) }));
    await expect(t.back(c, cfg, ALICE_SECRET, { ...input, market: 1 }, NOW)).rejects.toThrow(/not open/);
    await expect(t.back(c, cfg, ALICE_SECRET, { ...input, stake_usdc: "0.05" }, NOW)).rejects.toThrow(/minimum of 0.1/);
    c.balance = 1n;
    await expect(t.back(c, cfg, ALICE_SECRET, input, NOW)).rejects.toThrow(/less than the 0.5 stake/);
    expect(c.calls).toEqual([]);
  });

  it("scrubs the secret out of any text", () => {
    expect(t.scrub(`bad key ${ALICE_SECRET} here`, ALICE_SECRET)).toBe("bad key [secret] here");
  });
});
