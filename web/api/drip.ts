/**
 * POST /api/drip  { "address": "G..." }
 *
 * Sends 0.5 testnet USDC to a throwaway test account so it can back a train. Runs as a
 * Vercel function (and as dev-server middleware locally). The sending key comes from the
 * `DRIP_SECRET` environment variable, a testnet account holding Circle testnet USDC. It is
 * never committed. Without it the drip answers 503 and the page points people at Circle's faucet.
 *
 * Limits: testnet only, a fixed amount, and only to an account that already trusts USDC
 * and holds less than the drip amount.
 */
import { Asset, BASE_FEE, Horizon, Keypair, Networks, Operation, StrKey, TransactionBuilder } from "@stellar/stellar-sdk";

declare const process: { env: Record<string, string | undefined> };

const HORIZON_URL = "https://horizon-testnet.stellar.org";
const USDC = new Asset("USDC", "GBBD47IF6LWK7P7MDEVSCWR7DPUWV3NY3DTQEVFL4NAT4AQH3ZLLFLA5");
const AMOUNT = "0.5";

function json(status: number, body: unknown): Response {
  return new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } });
}

function usdcBalance(acct: Horizon.AccountResponse): number | undefined {
  const line = acct.balances.find((b) => "asset_code" in b && b.asset_code === USDC.code && "asset_issuer" in b && b.asset_issuer === USDC.issuer);
  return line ? Number(line.balance) : undefined;
}

export async function POST(request: Request): Promise<Response> {
  const secret = process.env.DRIP_SECRET;
  if (!secret) return json(503, { error: "The drip is not configured here." });

  let address: unknown;
  try {
    address = ((await request.json()) as { address?: unknown }).address;
  } catch {
    return json(400, { error: "Send JSON: { \"address\": \"G...\" }" });
  }
  if (typeof address !== "string" || !StrKey.isValidEd25519PublicKey(address)) return json(400, { error: "Not a Stellar account address." });

  const horizon = new Horizon.Server(HORIZON_URL);
  let dest: Horizon.AccountResponse;
  try {
    dest = await horizon.loadAccount(address);
  } catch {
    return json(400, { error: "That account does not exist on testnet yet. Fund it with friendbot first." });
  }
  const held = usdcBalance(dest);
  if (held === undefined) return json(400, { error: "That account has no USDC trustline." });
  if (held >= Number(AMOUNT)) return json(429, { error: "That account already holds testnet USDC." });

  const kp = Keypair.fromSecret(secret);
  const source = await horizon.loadAccount(kp.publicKey());
  const tx = new TransactionBuilder(source, { fee: BASE_FEE, networkPassphrase: Networks.TESTNET })
    .addOperation(Operation.payment({ destination: address, asset: USDC, amount: AMOUNT }))
    .setTimeout(60)
    .build();
  tx.sign(kp);
  try {
    const res = await horizon.submitTransaction(tx);
    return json(200, { hash: res.hash, amount: AMOUNT });
  } catch {
    return json(502, { error: "Testnet refused the payment. The drip may be empty." });
  }
}
