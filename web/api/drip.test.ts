import { afterEach, describe, expect, it } from "vitest";
import { ACCOUNT_WASM_HASH } from "./_lib/chain";
import { RateLimiter } from "./_lib/policy";
import { POST, addressKind, dripToContract, dripsPerIp, type ContractDripDeps } from "./drip";

const req = (body: string) => new Request("http://localhost/api/drip", { method: "POST", body, headers: { "content-type": "application/json" } });

describe("drip", () => {
  const before = process.env.DRIP_SECRET;
  afterEach(() => {
    if (before === undefined) delete process.env.DRIP_SECRET;
    else process.env.DRIP_SECRET = before;
  });

  it("says so when it is not configured", async () => {
    delete process.env.DRIP_SECRET;
    const r = await POST(req(JSON.stringify({ address: "GCYE2OTWALDRYVC64NNHUK5GVTHFOF6D7CTU67XQV2F463GMBGBGZLDL" })));
    expect(r.status).toBe(503);
  });

  it("refuses what is not an account address, before touching the network", async () => {
    process.env.DRIP_SECRET = "SDUMMY";
    expect((await POST(req("not json"))).status).toBe(400);
    expect((await POST(req(JSON.stringify({ address: "GNOPE" })))).status).toBe(400);
    expect((await POST(req(JSON.stringify({})))).status).toBe(400);
  });
});

describe("drip addresses", () => {
  const PASSKEY_ACCOUNT = "CCZS6FRJLZRBSPKIVSAU2WIOSFLUMF7U6NA2D7GD44ARJMRWZ3UQPVJO";

  it("tells accounts, contracts and junk apart", () => {
    expect(addressKind("GCYE2OTWALDRYVC64NNHUK5GVTHFOF6D7CTU67XQV2F463GMBGBGZLDL")).toBe("account");
    expect(addressKind(PASSKEY_ACCOUNT)).toBe("contract");
    expect(addressKind("CNOPE")).toBeUndefined();
    expect(addressKind("SDUMMY")).toBeUndefined();
    expect(addressKind(42)).toBeUndefined();
  });

  const fake = (o: Partial<ContractDripDeps> = {}): ContractDripDeps & { sent: bigint[] } => {
    const sent: bigint[] = [];
    return {
      sent,
      wasmHash: async () => ACCOUNT_WASM_HASH,
      usdcBalance: async () => 0n,
      transfer: async (_c, amount) => {
        sent.push(amount);
        return "ab".repeat(32);
      },
      ...o,
    };
  };

  it("sends 0.5 USDC through the USDC contract to an empty passkey account", async () => {
    const deps = fake();
    const r = await dripToContract(PASSKEY_ACCOUNT, deps);
    expect(r.status).toBe(200);
    expect(await r.json()).toEqual({ hash: "ab".repeat(32), amount: "0.5" });
    expect(deps.sent).toEqual([5_000_000n]);
  });

  it("refuses a passkey account that already holds USDC", async () => {
    const deps = fake({ usdcBalance: async () => 1n });
    expect((await dripToContract(PASSKEY_ACCOUNT, deps)).status).toBe(429);
    expect(deps.sent).toEqual([]);
  });

  it("refuses contracts that are not passkey accounts, and contracts that do not exist", async () => {
    const other = fake({ wasmHash: async () => "00".repeat(32) });
    expect((await dripToContract(PASSKEY_ACCOUNT, other)).status).toBe(400);
    const missing = fake({ wasmHash: async () => undefined });
    expect((await dripToContract(PASSKEY_ACCOUNT, missing)).status).toBe(400);
    expect([...other.sent, ...missing.sent]).toEqual([]);
  });

  it("answers 502 when testnet refuses the transfer", async () => {
    const deps = fake({ transfer: async () => Promise.reject(new Error("tx failed")) });
    expect((await dripToContract(PASSKEY_ACCOUNT, deps)).status).toBe(502);
  });

  it("accepts a contract address at the endpoint and rate-limits each IP", async () => {
    process.env.DRIP_SECRET = "SDUMMY";
    const r = (address: string, ip: string) =>
      POST(new Request("http://localhost/api/drip", { method: "POST", body: JSON.stringify({ address }), headers: { "content-type": "application/json", "x-forwarded-for": ip } }));
    expect((await r("CNOPE", "192.0.2.9")).status).toBe(400);
    for (let i = 0; i < dripsPerIp.limit; i++) dripsPerIp.take("192.0.2.10");
    expect((await r(PASSKEY_ACCOUNT, "192.0.2.10")).status).toBe(429);
  });

  it("says when a limit lifts, and does not count a drip that failed", () => {
    let t = 0;
    const l = new RateLimiter(2, 60_000, () => t);
    expect([l.take("a"), l.take("a"), l.take("a")]).toEqual([true, true, false]);
    t = 20_000;
    expect(l.retryAfter("a")).toBe(40);
    l.giveBack("a");
    expect(l.take("a")).toBe(true);
    expect(l.retryAfter("nobody")).toBe(0);
  });
});
