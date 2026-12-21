import { afterEach, describe, expect, it } from "vitest";
import type { AddressInfo } from "node:net";
import type { Server } from "node:http";
import { x402Client, x402HTTPClient } from "@x402/core/client";
import type { FacilitatorClient } from "@x402/core/server";
import { createApp, DEFAULT_CONFIG, PAID_PATH } from "./app.js";
import type { Lookup } from "./oracle.js";

const PAYER = "GCOJGGZJIUQJT66X2UQRLYDNPO6OQU5H6FTT6IB72HK5YVX7WXOPXOKF";
const http = new x402HTTPClient(new x402Client());

function fakeFacilitator() {
  const calls: string[] = [];
  const f: FacilitatorClient & { calls: string[] } = {
    calls,
    getSupported: async () => ({ kinds: [{ x402Version: 2, scheme: "exact", network: "stellar:testnet", extra: { areFeesSponsored: true } }], extensions: [], signers: {} }),
    verify: async () => {
      calls.push("verify");
      return { isValid: true, payer: PAYER };
    },
    settle: async () => {
      calls.push("settle");
      return { success: true, transaction: "abc123", network: "stellar:testnet", payer: PAYER };
    },
  };
  return f;
}

const known: Lookup = {
  byId: async (id) =>
    id.toString("hex").startsWith("af5586") ? { subject: "check:market:2026-12-21:1", status: "Final", reads: 2, refusals: 0, outcome: { value: 365n, timestamp: 1797867022n } } : null,
};

let server: Server | undefined;
afterEach(() => server?.close());

async function start(opts: { unpaid?: boolean; facilitator?: FacilitatorClient } = {}) {
  const app = createApp({ ...DEFAULT_CONFIG, unpaid: !!opts.unpaid }, { lookup: known, facilitator: opts.facilitator ?? fakeFacilitator() });
  server = app.listen(0);
  await new Promise((r) => server!.once("listening", r));
  return `http://127.0.0.1:${(server!.address() as AddressInfo).port}`;
}

async function payHeaders(url: string) {
  const first = await fetch(url);
  const required = http.getPaymentRequiredResponse((n) => first.headers.get(n), await first.json());
  // A stand-in for the signed auth entry; the fake facilitator accepts it.
  const payload = { x402Version: 2, resource: required.resource, accepted: required.accepts[0], payload: { transaction: "AAAA" } };
  return http.encodePaymentSignatureHeader(payload as never);
}

describe("oracle API", () => {
  it("describes itself for free", async () => {
    const base = await start();
    const r = await fetch(base + "/");
    expect(r.status).toBe(200);
    expect(await r.json()).toMatchObject({ network: "stellar:testnet", pay_to: DEFAULT_CONFIG.payTo });
  });

  it("refuses a bad request before asking for payment", async () => {
    const base = await start();
    const r = await fetch(`${base}${PAID_PATH}?event=nothex`);
    expect(r.status).toBe(400);
    expect(r.headers.get("payment-required")).toBeNull();
  });

  it("asks for 0.01 testnet USDC to the pool admin with a 402", async () => {
    const base = await start();
    const r = await fetch(`${base}${PAID_PATH}?subject=check:market:2026-12-21:1`);
    expect(r.status).toBe(402);
    const req = http.getPaymentRequiredResponse((n) => r.headers.get(n), await r.json());
    expect(req.accepts[0]).toMatchObject({
      scheme: "exact",
      network: "stellar:testnet",
      amount: "100000",
      asset: "CBIELTK6YBZJU5UP2WWQEUCYKLPU6AUNZ2BQ4WWFEIE3USCIHMXQDAMA",
      payTo: "GA4JS4B2H6U4YUKZTBWASVI3MQC3DJQT5RKUMYFLP47TCRPIXQZAGMBW",
    });
  });

  it("answers once paid, settles, and returns the settlement", async () => {
    const f = fakeFacilitator();
    const base = await start({ facilitator: f });
    const url = `${base}${PAID_PATH}?subject=check:market:2026-12-21:1`;
    const r = await fetch(url, { headers: await payHeaders(url) });
    expect(r.status).toBe(200);
    expect(await r.json()).toMatchObject({ late: true, delay_seconds: 365, final: true });
    expect(f.calls).toEqual(["verify", "settle"]);
    expect(http.getPaymentSettleResponse((n) => r.headers.get(n)).transaction).toBe("abc123");
  });

  it("does not charge for an event the oracle does not know", async () => {
    const f = fakeFacilitator();
    const base = await start({ facilitator: f });
    const url = `${base}${PAID_PATH}?subject=gb-rail:arr:1:XXX`;
    const r = await fetch(url, { headers: await payHeaders(url) });
    expect(r.status).toBe(404);
    expect(f.calls).not.toContain("settle");
  });

  it("refuses a payment the facilitator rejects", async () => {
    const f = fakeFacilitator();
    f.verify = async () => ({ isValid: false, invalidReason: "insufficient_funds", payer: PAYER });
    const base = await start({ facilitator: f });
    const url = `${base}${PAID_PATH}?subject=check:market:2026-12-21:1`;
    const r = await fetch(url, { headers: await payHeaders(url) });
    expect(r.status).toBe(402);
  });

  it("can run unpaid for local development", async () => {
    const base = await start({ unpaid: true });
    const r = await fetch(`${base}${PAID_PATH}?subject=check:market:2026-12-21:1`);
    expect(r.status).toBe(200);
  });
});
