import { afterEach, describe, expect, it } from "vitest";
import { Address, Keypair, xdr } from "sdk17";
import deployment from "../../deployments/testnet.json";
import { ACCOUNT_WASM_HASH, MARKET, SHARED_DEPLOYER, USDC_SAC } from "./_lib/chain";
import { MAX_FEE_STROOPS, RateLimiter, Refusal, checkFee, checkRequest, clientIp } from "./_lib/policy";
import { POST, perIp } from "./relay";

const PASSKEY_ACCOUNT = "CCZS6FRJLZRBSPKIVSAU2WIOSFLUMF7U6NA2D7GD44ARJMRWZ3UQPVJO";
const CLASSIC = "GCYE2OTWALDRYVC64NNHUK5GVTHFOF6D7CTU67XQV2F463GMBGBGZLDL";
const OTHER_CONTRACT = "CDCJ7BFE374FHZWBTQYFY3U7O7354EVG6CNYCT2SMVUTKC4FGPGZNEC3";

const b64 = (x: { toXDR(f: "base64"): string }) => x.toXDR("base64");

function call(contract: string, fn: string) {
  return new xdr.InvokeContractArgs({ contractAddress: new Address(contract).toScAddress(), functionName: fn, args: [] });
}

function addressAuth(signer: string, root: xdr.SorobanAuthorizedFunction) {
  return new xdr.SorobanAuthorizationEntry({
    credentials: xdr.SorobanCredentials.sorobanCredentialsAddress(
      new xdr.SorobanAddressCredentials({ address: new Address(signer).toScAddress(), nonce: 1n, signatureExpirationLedger: 0, signature: xdr.ScVal.scvVoid() }),
    ),
    rootInvocation: new xdr.SorobanAuthorizedInvocation({ function: root, subInvocations: [] }),
  });
}

function invoke(contract: string, fn: string, signer: string | "source" | null = PASSKEY_ACCOUNT) {
  const args = call(contract, fn);
  const root = xdr.SorobanAuthorizedFunction.sorobanAuthorizedFunctionTypeContractFn(args);
  const auth =
    signer === null
      ? []
      : signer === "source"
        ? [new xdr.SorobanAuthorizationEntry({ credentials: xdr.SorobanCredentials.sorobanCredentialsSourceAccount(), rootInvocation: new xdr.SorobanAuthorizedInvocation({ function: root, subInvocations: [] }) })]
        : [addressAuth(signer, root)];
  return { func: b64(xdr.HostFunction.hostFunctionTypeInvokeContract(args)), auth: auth.map(b64) };
}

function deploy(opts: { wasm?: string; deployer?: string; signer?: string } = {}) {
  const args = new xdr.CreateContractArgsV2({
    contractIdPreimage: xdr.ContractIdPreimage.contractIdPreimageFromAddress(
      new xdr.ContractIdPreimageFromAddress({ address: new Address(opts.deployer ?? SHARED_DEPLOYER).toScAddress(), salt: new Uint8Array(32) }),
    ),
    executable: xdr.ContractExecutable.contractExecutableWasm(Uint8Array.from((opts.wasm ?? ACCOUNT_WASM_HASH).match(/../g)!.map((h) => parseInt(h, 16)))),
    constructorArgs: [],
  });
  const root = xdr.SorobanAuthorizedFunction.sorobanAuthorizedFunctionTypeCreateContractV2HostFn(args);
  return { func: b64(xdr.HostFunction.hostFunctionTypeCreateContractV2(args)), auth: [b64(addressAuth(opts.signer ?? opts.deployer ?? SHARED_DEPLOYER, root))] };
}

const refused = (body: unknown) => {
  try {
    checkRequest(body);
  } catch (e) {
    expect(e).toBeInstanceOf(Refusal);
    return (e as Refusal).message;
  }
  throw new Error("expected a refusal");
};

describe("relay allowlist", () => {
  it("uses the deployed market and USDC contracts", () => {
    expect(MARKET).toBe(deployment.market);
    expect(USDC_SAC).toBe(deployment.usdc);
  });

  it("sponsors a passkey account backing, depositing and withdrawing on the market", () => {
    for (const fn of ["back", "deposit", "withdraw"]) {
      const a = checkRequest(invoke(MARKET, fn));
      expect(a).toMatchObject({ kind: "invoke", target: MARKET, fn });
    }
  });

  it("sponsors a passkey account's USDC transfer", () => {
    expect(checkRequest(invoke(USDC_SAC, "transfer")).fn).toBe("transfer");
  });

  it("sponsors the kit's smart account deploy", () => {
    expect(checkRequest(deploy())).toMatchObject({ kind: "deploy", target: SHARED_DEPLOYER });
  });

  it("refuses any other contract", () => {
    expect(refused(invoke(OTHER_CONTRACT, "deposit"))).toMatch(/market and USDC/);
  });

  it("refuses other functions on allowed contracts", () => {
    expect(refused(invoke(MARKET, "settle"))).toMatch(/does not pay for settle/);
    expect(refused(invoke(MARKET, "list"))).toMatch(/does not pay for list/);
    expect(refused(invoke(USDC_SAC, "approve"))).toMatch(/approve/);
    expect(refused(invoke(USDC_SAC, "set_admin"))).toMatch(/set_admin/);
  });

  it("refuses source-account authorization, which the sponsor's own signature would cover", () => {
    expect(refused(invoke(MARKET, "back", "source"))).toMatch(/Source-account/);
  });

  it("refuses calls with no signature and calls signed by a classic account", () => {
    expect(refused(invoke(MARKET, "back", null))).toMatch(/passkey account's signature/);
    expect(refused(invoke(USDC_SAC, "transfer", CLASSIC))).toMatch(/passkey smart accounts/);
  });

  it("refuses deploys of other code or from another deployer", () => {
    expect(refused(deploy({ wasm: "00".repeat(32) }))).toMatch(/passkey smart account contract/);
    const other = Keypair.random().publicKey();
    expect(refused(deploy({ deployer: other }))).toMatch(/deployer/);
    expect(refused(deploy({ signer: CLASSIC }))).toMatch(/deployer's signature/);
  });

  it("refuses malformed bodies and signed envelopes", () => {
    expect(refused(null)).toMatch(/Expected/);
    expect(refused({ func: 1, auth: [] })).toMatch(/Expected/);
    expect(refused({ func: "AAAA", auth: "x" })).toMatch(/Expected/);
    expect(refused({ func: "not xdr", auth: [] })).toMatch(/not valid/);
    expect(refused({ xdr: "AAAA" })).toMatch(/Signed envelopes/);
    const many = invoke(MARKET, "back");
    expect(refused({ ...many, auth: Array(9).fill(many.auth[0]) })).toMatch(/Too many/);
  });
});

describe("fee cap", () => {
  it("passes fees up to the cap and refuses above it", () => {
    expect(() => checkFee("13414")).not.toThrow();
    expect(() => checkFee(MAX_FEE_STROOPS)).not.toThrow();
    expect(() => checkFee(MAX_FEE_STROOPS + 1n)).toThrow(/limit/);
  });
});

describe("rate limit", () => {
  it("allows the limit per window per key, then refuses until the window ends", () => {
    let t = 0;
    const rl = new RateLimiter(3, 1000, () => t);
    expect([rl.take("a"), rl.take("a"), rl.take("a"), rl.take("a")]).toEqual([true, true, true, false]);
    expect(rl.take("b")).toBe(true);
    t = 999;
    expect(rl.take("a")).toBe(false);
    t = 1000;
    expect(rl.take("a")).toBe(true);
  });

  it("reads the client IP from the first forwarded hop", () => {
    expect(clientIp(new Headers({ "x-forwarded-for": "203.0.113.7, 10.0.0.1" }))).toBe("203.0.113.7");
    expect(clientIp(new Headers({ "x-real-ip": "198.51.100.2" }))).toBe("198.51.100.2");
    expect(clientIp(new Headers())).toBe("unknown");
  });
});

describe("relay endpoint", () => {
  const before = process.env.SPONSOR_SECRET;
  afterEach(() => {
    if (before === undefined) delete process.env.SPONSOR_SECRET;
    else process.env.SPONSOR_SECRET = before;
  });
  const req = (body: unknown, ip: string) =>
    new Request("http://localhost/api/relay", { method: "POST", body: JSON.stringify(body), headers: { "content-type": "application/json", "x-forwarded-for": ip } });

  it("says so when the sponsor is not configured", async () => {
    delete process.env.SPONSOR_SECRET;
    expect((await POST(req(invoke(MARKET, "back"), "192.0.2.1"))).status).toBe(503);
  });

  it("refuses a disallowed call in plain words, before touching the network", async () => {
    process.env.SPONSOR_SECRET = Keypair.random().secret();
    const r = await POST(req(invoke(OTHER_CONTRACT, "deposit"), "192.0.2.2"));
    expect(r.status).toBe(400);
    expect(await r.json()).toMatchObject({ success: false, code: "REFUSED" });
  });

  it("rate-limits one IP after its allowance", async () => {
    process.env.SPONSOR_SECRET = Keypair.random().secret();
    const statuses: number[] = [];
    for (let i = 0; i < perIp.limit + 1; i++) statuses.push((await POST(req({ nope: true }, "192.0.2.3"))).status);
    expect(statuses.slice(0, perIp.limit).every((s) => s === 400)).toBe(true);
    expect(statuses.at(-1)).toBe(429);
    expect((await POST(req({ nope: true }, "192.0.2.4"))).status).toBe(400);
  });
});
