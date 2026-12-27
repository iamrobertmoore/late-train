/**
 * POST /api/drip  { "address": "G..." | "C..." }
 *
 * Sends 0.5 testnet USDC to a new account so it can back a train. Runs as a Vercel function
 * (and as dev-server middleware locally). The sending key comes from the `DRIP_SECRET`
 * environment variable, a testnet account holding Circle testnet USDC. It is never committed.
 * Without it the drip answers 503 and the page points people at Circle's faucet.
 *
 * Two kinds of address:
 *  - `G...`, a throwaway test account: a classic USDC payment. It must already trust USDC.
 *  - `C...`, a passkey smart account: a `transfer` on the USDC contract. It must run the
 *    passkey account contract, so the drip cannot be pointed at any other contract.
 *
 * Limits: testnet only, a fixed amount, a per-IP rate limit, and never to an account that
 * already holds testnet USDC.
 */
import { Address, Asset, BASE_FEE, Contract, Horizon, Keypair, Networks, Operation, StrKey, TransactionBuilder, nativeToScVal, rpc, scValToNative, xdr } from "sdk17";
import { Channels, channelKey } from "./_lib/channels.js";
import { ACCOUNT_WASM_HASH, RPC_URL, USDC_SAC } from "./_lib/chain.js";
import { RateLimiter, clientIp, hashHex } from "./_lib/policy.js";

declare const process: { env: Record<string, string | undefined> };

const HORIZON_URL = "https://horizon-testnet.stellar.org";
const USDC = new Asset("USDC", "GBBD47IF6LWK7P7MDEVSCWR7DPUWV3NY3DTQEVFL4NAT4AQH3ZLLFLA5");
const FRIENDBOT_URL = "https://friendbot.stellar.org";
const AMOUNT = "0.5";
const AMOUNT_UNITS = 5_000_000n;

/** 20 drips per IP per hour: enough for a room of people on one connection. Only drips that are sent count. */
export const dripsPerIp = new RateLimiter(20, 60 * 60_000);

const channels = new Channels();

/** Loads the account that will carry a top-up, opening it with friendbot the first time. */
async function openChannel<T>(key: Keypair, load: (publicKey: string) => Promise<T>): Promise<T> {
  try {
    return await load(key.publicKey());
  } catch {
    await fetch(`${FRIENDBOT_URL}?addr=${key.publicKey()}`);
    return load(key.publicKey());
  }
}

function json(status: number, body: unknown): Response {
  return new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } });
}

/** Which kind of address this is, or undefined when it is neither. */
export function addressKind(address: unknown): "account" | "contract" | undefined {
  if (typeof address !== "string") return undefined;
  if (StrKey.isValidEd25519PublicKey(address)) return "account";
  if (StrKey.isValidContract(address)) return "contract";
  return undefined;
}

function usdcBalance(acct: Horizon.AccountResponse): number | undefined {
  const line = acct.balances.find((b) => "asset_code" in b && b.asset_code === USDC.code && "asset_issuer" in b && b.asset_issuer === USDC.issuer);
  return line ? Number(line.balance) : undefined;
}

async function dripToAccount(kp: Keypair, address: string): Promise<Response> {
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

  // Another copy of this function can still pick the same channel, and then one payment is refused: try again on another.
  for (let i = 0; i < 3; i++) {
    try {
      const hash = await channels.with(async (n) => {
        const channel = channelKey(kp.secret(), n);
        const source = await openChannel(channel, (k) => horizon.loadAccount(k));
        const tx = new TransactionBuilder(source, { fee: BASE_FEE, networkPassphrase: Networks.TESTNET })
          .addOperation(Operation.payment({ source: kp.publicKey(), destination: address, asset: USDC, amount: AMOUNT }))
          .setTimeout(60)
          .build();
        tx.sign(channel, kp);
        return (await horizon.submitTransaction(tx)).hash;
      });
      return json(200, { hash, amount: AMOUNT });
    } catch (err) {
      const code = (err as { response?: { data?: { extras?: { result_codes?: { transaction?: string } } } } }).response?.data?.extras?.result_codes?.transaction;
      if (code !== "tx_bad_seq") break;
    }
  }
  return json(502, { error: "Testnet refused the payment. The drip may be empty." });
}

/** The chain reads and the transfer a contract drip needs; swapped for fakes in tests. */
export interface ContractDripDeps {
  /** The contract's WASM hash in hex, or undefined when no such contract exists. */
  wasmHash(contract: string): Promise<string | undefined>;
  /** The contract's USDC balance in token units. */
  usdcBalance(contract: string): Promise<bigint>;
  /** Sends `amount` USDC units to the contract and returns the tx hash. */
  transfer(contract: string, amount: bigint): Promise<string>;
}

export async function dripToContract(address: string, deps: ContractDripDeps): Promise<Response> {
  let hash: string | undefined;
  try {
    hash = await deps.wasmHash(address);
  } catch {
    return json(502, { error: "Testnet did not answer. Try again in a moment." });
  }
  if (!hash) return json(400, { error: "That contract does not exist on testnet." });
  if (hash !== ACCOUNT_WASM_HASH) return json(400, { error: "The drip only sends to Late Train passkey accounts." });
  const held = await deps.usdcBalance(address);
  if (held > 0n) return json(429, { error: "That account already holds testnet USDC." });
  try {
    return json(200, { hash: await deps.transfer(address, AMOUNT_UNITS), amount: AMOUNT });
  } catch {
    return json(502, { error: "Testnet refused the transfer. The drip may be empty." });
  }
}

/** The real chain behind a contract drip: Soroban RPC reads and a USDC `transfer` signed by the drip key. */
export function rpcDeps(kp: Keypair): ContractDripDeps {
  const server = new rpc.Server(RPC_URL);
  const usdc = new Contract(USDC_SAC);
  return {
    async wasmHash(contract) {
      const key = xdr.LedgerKey.contractData(
        new xdr.LedgerKeyContractData({
          contract: new Address(contract).toScAddress(),
          key: xdr.ScVal.scvLedgerKeyContractInstance(),
          durability: xdr.ContractDataDurability.persistent,
        }),
      );
      const res = await server.getLedgerEntries(key);
      const entry = res.entries[0];
      if (!entry) return undefined;
      const val = entry.val as unknown as { contractData: { val: { instance: { executable: { type: string; wasmHash?: Uint8Array | { value: Uint8Array } } } } } };
      const exe = val.contractData.val.instance.executable;
      return hashHex(exe.wasmHash);
    },
    async usdcBalance(contract) {
      const source = await server.getAccount(kp.publicKey());
      const tx = new TransactionBuilder(source, { fee: BASE_FEE, networkPassphrase: Networks.TESTNET })
        .addOperation(usdc.call("balance", new Address(contract).toScVal()))
        .setTimeout(30)
        .build();
      const sim = await server.simulateTransaction(tx);
      if (rpc.Api.isSimulationError(sim) || !sim.result) throw new Error("balance read failed");
      return BigInt(scValToNative(sim.result.retval) as bigint);
    },
    async transfer(contract, amount) {
      for (let i = 1; ; i++) {
        const hash = await channels.with(async (n) => {
          const channel = channelKey(kp.secret(), n);
          const source = await openChannel(channel, (k) => server.getAccount(k));
          const raw = new TransactionBuilder(source, { fee: BASE_FEE, networkPassphrase: Networks.TESTNET })
            .addOperation(
              Operation.invokeContractFunction({
                source: kp.publicKey(),
                contract: USDC_SAC,
                function: "transfer",
                args: [new Address(kp.publicKey()).toScVal(), new Address(contract).toScVal(), nativeToScVal(amount, { type: "i128" })],
              }),
            )
            .setTimeout(60)
            .build();
          const tx = await server.prepareTransaction(raw);
          tx.sign(channel, kp);
          const sent = await server.sendTransaction(tx);
          // Turned away before it reached a ledger, so nothing was sent and another channel can carry it.
          if (sent.status === "ERROR" || sent.status === "TRY_AGAIN_LATER") {
            if (i < 3) return undefined;
            throw new Error(sent.status);
          }
          const final = await server.pollTransaction(sent.hash, { attempts: 30 });
          if (final.status !== "SUCCESS") throw new Error(String(final.status));
          return sent.hash;
        });
        if (hash) return hash;
      }
    },
  };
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
  const kind = addressKind(address);
  if (!kind) return json(400, { error: "Not a Stellar account or contract address." });
  const ip = clientIp(request.headers);
  if (!dripsPerIp.take(ip)) return json(429, { error: "Too many drips from this connection. Try again later.", retryAfter: dripsPerIp.retryAfter(ip) });

  try {
    const kp = Keypair.fromSecret(secret);
    const res = await (kind === "account" ? dripToAccount(kp, address as string) : dripToContract(address as string, rpcDeps(kp)));
    if (!res.ok) dripsPerIp.giveBack(ip);
    return res;
  } catch {
    dripsPerIp.giveBack(ip);
    return json(502, { error: "Testnet did not answer. Try again in a moment." });
  }
}
