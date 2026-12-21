import { describe, expect, it } from "vitest";
import { Address, xdr } from "sdk17";
import deployment from "../../deployments/testnet.json";
import { ARRIVAL_ESCROW, USDC_SAC } from "./_lib/chain";
import { Refusal, checkRequest } from "./_lib/policy";

const PASSKEY_ACCOUNT = "CCZS6FRJLZRBSPKIVSAU2WIOSFLUMF7U6NA2D7GD44ARJMRWZ3UQPVJO";
const CLASSIC = "GCYE2OTWALDRYVC64NNHUK5GVTHFOF6D7CTU67XQV2F463GMBGBGZLDL";
const b64 = (x: { toXDR(f: "base64"): string }) => x.toXDR("base64");

function body(contract: string, fn: string, signer?: string | "source") {
  const args = new xdr.InvokeContractArgs({ contractAddress: new Address(contract).toScAddress(), functionName: fn, args: [] });
  const root = new xdr.SorobanAuthorizedInvocation({ function: xdr.SorobanAuthorizedFunction.sorobanAuthorizedFunctionTypeContractFn(args), subInvocations: [] });
  const auth =
    signer === undefined
      ? []
      : signer === "source"
        ? [new xdr.SorobanAuthorizationEntry({ credentials: xdr.SorobanCredentials.sorobanCredentialsSourceAccount(), rootInvocation: root })]
        : [
            new xdr.SorobanAuthorizationEntry({
              credentials: xdr.SorobanCredentials.sorobanCredentialsAddress(
                new xdr.SorobanAddressCredentials({ address: new Address(signer).toScAddress(), nonce: 1n, signatureExpirationLedger: 0, signature: xdr.ScVal.scvVoid() }),
              ),
              rootInvocation: root,
            }),
          ];
  return { func: b64(xdr.HostFunction.hostFunctionTypeInvokeContract(args)), auth: auth.map(b64) };
}

const refused = (b: unknown) => {
  try {
    checkRequest(b);
  } catch (e) {
    expect(e).toBeInstanceOf(Refusal);
    return (e as Refusal).message;
  }
  throw new Error("expected a refusal");
};

describe("relay allowlist: arrival escrow", () => {
  it("uses the deployed arrival escrow", () => {
    expect(ARRIVAL_ESCROW).toBe(deployment.arrivalEscrow);
  });

  it("sponsors a passkey account locking USDC for a train", () => {
    expect(checkRequest(body(ARRIVAL_ESCROW, "lock", PASSKEY_ACCOUNT))).toMatchObject({ kind: "invoke", target: ARRIVAL_ESCROW, fn: "lock" });
  });

  it("refuses a lock with no signature, a classic signer or source-account auth", () => {
    expect(refused(body(ARRIVAL_ESCROW, "lock"))).toMatch(/passkey account's signature/);
    expect(refused(body(ARRIVAL_ESCROW, "lock", CLASSIC))).toMatch(/passkey smart accounts/);
    expect(refused(body(ARRIVAL_ESCROW, "lock", "source"))).toMatch(/Source-account/);
  });

  it("sponsors release with no authorization at all, since anyone may call it", () => {
    const a = checkRequest(body(ARRIVAL_ESCROW, "release"));
    expect(a).toMatchObject({ kind: "invoke", target: ARRIVAL_ESCROW, fn: "release" });
    expect(a.auth).toHaveLength(0);
  });

  it("refuses a release that carries authorization entries", () => {
    expect(refused(body(ARRIVAL_ESCROW, "release", PASSKEY_ACCOUNT))).toMatch(/needs no signature/);
    expect(refused(body(ARRIVAL_ESCROW, "release", "source"))).toMatch(/Source-account/);
  });

  it("refuses the escrow's read and any other function", () => {
    expect(refused(body(ARRIVAL_ESCROW, "deal", PASSKEY_ACCOUNT))).toMatch(/does not pay for deal/);
    expect(refused(body(ARRIVAL_ESCROW, "upgrade", PASSKEY_ACCOUNT))).toMatch(/does not pay for upgrade/);
  });

  it("keeps unsigned calls to the escrow's release only", () => {
    expect(refused(body(USDC_SAC, "transfer"))).toMatch(/passkey account's signature/);
  });
});
