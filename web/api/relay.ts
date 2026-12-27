/**
 * POST /api/relay  { "func": "<HostFunction XDR>", "auth": ["<SorobanAuthorizationEntry XDR>", ...] }
 * GET  /api/relay  -> { "sponsor": "G..." }
 *
 * The fee sponsor for passkey accounts. It speaks the Smart Account Kit relayer protocol:
 * the page sends a host function and the auth entries the passkey signed; the relay wraps them
 * in a transaction whose source is the sponsor, simulates, checks, signs and submits, and
 * answers `{ success: true, data: { hash } }`. Passkey accounts hold no XLM.
 *
 * The sponsor key comes from the `SPONSOR_SECRET` environment variable. It is never committed,
 * logged or sent to the browser. Without it the relay answers 503 and the page offers the
 * test account instead.
 *
 * Limits: the allowlist in `_lib/policy.ts`, a fee cap per transaction, a per-IP rate limit,
 * a stricter one for account creation, and a daily fee budget per instance.
 */
import { Keypair, Operation, TransactionBuilder, rpc } from "sdk17";
import { PASSPHRASE, RPC_URL } from "./_lib/chain.js";
import { MAX_BODY_BYTES, RateLimiter, Refusal, assertNoSourceAccountAuth, checkFee, checkRequest, clientIp } from "./_lib/policy.js";

declare const process: { env: Record<string, string | undefined> };

/** Any sponsored request: 40 per IP per 10 minutes. */
export const perIp = new RateLimiter(40, 10 * 60_000);
/** Account creation: 12 per IP per hour, so people trying it on one wifi or one mobile network are not turned away. */
export const deploysPerIp = new RateLimiter(12, 60 * 60_000);
/** Fees this instance will pay per UTC day, in stroops (1,000 XLM of testnet). */
const DAILY_BUDGET = 10_000_000_000n;
let spent = { day: "", stroops: 0n };

let queue: Promise<unknown> = Promise.resolve();

function json(status: number, body: unknown): Response {
  return new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json", "cache-control": "no-store" } });
}

function refuse(message: string, status = 400, code = "REFUSED"): Response {
  return json(status, { success: false, error: message, code });
}

function sponsor(): Keypair | undefined {
  const secret = process.env.SPONSOR_SECRET;
  if (!secret) return undefined;
  try {
    return Keypair.fromSecret(secret);
  } catch {
    return undefined;
  }
}

function charge(fee: bigint): void {
  const day = new Date().toISOString().slice(0, 10);
  if (spent.day !== day) spent = { day, stroops: 0n };
  if (spent.stroops + fee > DAILY_BUDGET) throw new Refusal("The sponsor has spent today's fee budget. Use the test account instead.", 503, "BUDGET");
  spent.stroops += fee;
}

async function submit(kp: Keypair, func: Parameters<typeof Operation.invokeHostFunction>[0]["func"], auth: Parameters<typeof Operation.invokeHostFunction>[0]["auth"]) {
  const server = new rpc.Server(RPC_URL);
  const account = await server.getAccount(kp.publicKey());
  const raw = new TransactionBuilder(account, { fee: "100", networkPassphrase: PASSPHRASE })
    .addOperation(Operation.invokeHostFunction({ func, auth }))
    .setTimeout(60)
    .build();
  const sim = await server.simulateTransaction(raw);
  if (rpc.Api.isSimulationError(sim)) throw new Refusal(`Simulation failed: ${sim.error}`, 400, "SIMULATION_FAILED");
  if (rpc.Api.isSimulationRestore(sim)) throw new Refusal("That call needs a ledger restore first.", 400, "SIMULATION_FAILED");
  const tx = rpc.assembleTransaction(raw, sim).build();
  // Simulation must not have added any authorization for the sponsor itself.
  const op = tx.operations[0] as { auth?: Parameters<typeof assertNoSourceAccountAuth>[0] };
  assertNoSourceAccountAuth(op.auth ?? []);
  checkFee(tx.fee);
  charge(BigInt(tx.fee));
  tx.sign(kp);
  const sent = await server.sendTransaction(tx);
  if (sent.status === "ERROR" || sent.status === "TRY_AGAIN_LATER") {
    throw new Refusal(sent.status === "TRY_AGAIN_LATER" ? "Testnet is busy. Try again in a moment." : "Testnet refused the transaction.", 502, "ONCHAIN_FAILED");
  }
  // Wait for the ledger so the next queued transaction sees the new sequence number.
  const final = await server.pollTransaction(sent.hash, { attempts: 30 });
  if (final.status !== "SUCCESS") throw new Refusal(`The transaction ${final.status === "FAILED" ? "failed on chain" : "did not confirm in time"}.`, 502, "ONCHAIN_FAILED");
  return { hash: sent.hash, status: String(final.status), fee: tx.fee };
}

export async function GET(): Promise<Response> {
  const kp = sponsor();
  return kp ? json(200, { sponsor: kp.publicKey() }) : json(503, { error: "The sponsor is not configured here." });
}

export async function POST(request: Request): Promise<Response> {
  const kp = sponsor();
  if (!kp) return refuse("The sponsor is not configured here.", 503, "UNAVAILABLE");
  const ip = clientIp(request.headers);
  if (!perIp.take(ip)) return refuse("Too many requests from this connection. Wait a few minutes and try again.", 429, "RATE_LIMITED");

  const text = await request.text();
  if (text.length > MAX_BODY_BYTES) return refuse("That request is too large.", 413);
  let body: unknown;
  try {
    body = JSON.parse(text);
  } catch {
    return refuse("Send JSON: { func, auth[] }.");
  }

  try {
    const allowed = checkRequest(body);
    if (allowed.kind === "deploy" && !deploysPerIp.take(ip)) {
      return refuse("Too many new accounts from this connection. Try again in an hour, or use the test account.", 429, "RATE_LIMITED");
    }
    const run = () => submit(kp, allowed.func, allowed.auth);
    const p = queue.then(run, run);
    queue = p.catch(() => undefined);
    const data = await p;
    console.log(`[relay] ${allowed.kind} ${allowed.fn} ${data.hash} fee ${data.fee}`);
    return json(200, { success: true, data });
  } catch (err) {
    if (err instanceof Refusal) return refuse(err.message, err.status, err.code);
    console.log(`[relay] error ${(err instanceof Error ? err.message : String(err)).slice(0, 200)}`);
    return refuse("Testnet did not answer. Try again in a moment.", 502, "UPSTREAM");
  }
}
