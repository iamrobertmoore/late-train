/**
 * Makes a fresh clone able to sign in with a passkey and back a train, with keys of its own.
 *
 *   pnpm setup:local
 *
 * Creates two new testnet accounts and writes their secrets to web/.env.local (ignored by git;
 * never sent to the browser):
 *  - SPONSOR_SECRET pays the network fee for passkey accounts. Friendbot funds it with testnet
 *    XLM, which is all it needs.
 *  - DRIP_SECRET gives each new account 0.5 testnet USDC. This script adds the USDC trustline;
 *    the USDC itself comes from Circle's testnet faucet (https://faucet.circle.com, choose
 *    Stellar testnet), sent to the address printed at the end.
 *
 * Testnet only. An existing web/.env.local is left as it is; pass --force to replace it, or
 * --out <file> to write somewhere else.
 */
import { existsSync, writeFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { parseArgs } from "node:util";
import { Asset, BASE_FEE, Horizon, Keypair, Networks, Operation, TransactionBuilder } from "@stellar/stellar-sdk";

const HORIZON = "https://horizon-testnet.stellar.org";
const USDC = new Asset("USDC", "GBBD47IF6LWK7P7MDEVSCWR7DPUWV3NY3DTQEVFL4NAT4AQH3ZLLFLA5");

const { values } = parseArgs({ options: { force: { type: "boolean" }, out: { type: "string" } } });
const out = values.out ?? fileURLToPath(new URL("../.env.local", import.meta.url));
if (existsSync(out) && !values.force) {
  console.log(`${out} exists; leaving it as it is (pass --force to replace it).`);
  process.exit(0);
}

async function friendbot(kp: Keypair): Promise<void> {
  const res = await fetch(`https://friendbot.stellar.org/?addr=${kp.publicKey()}`);
  if (!res.ok) throw new Error(`friendbot refused ${kp.publicKey()}: HTTP ${res.status}`);
}

const horizon = new Horizon.Server(HORIZON);
const sponsor = Keypair.random();
const drip = Keypair.random();
await Promise.all([friendbot(sponsor), friendbot(drip)]);

const account = await horizon.loadAccount(drip.publicKey());
const tx = new TransactionBuilder(account, { fee: BASE_FEE, networkPassphrase: Networks.TESTNET })
  .addOperation(Operation.changeTrust({ asset: USDC }))
  .setTimeout(60)
  .build();
tx.sign(drip);
await horizon.submitTransaction(tx);

writeFileSync(
  out,
  `# Testnet keys made by pnpm setup:local. Never commit this file.\nSPONSOR_SECRET=${sponsor.secret()}\nDRIP_SECRET=${drip.secret()}\n`,
  { mode: 0o600 },
);
console.log(`Wrote ${out}.`);
console.log(`Sponsor ${sponsor.publicKey()}: funded by friendbot; passkey sign-in works now.`);
console.log(`Drip    ${drip.publicKey()}: trusts USDC. Send it testnet USDC from https://faucet.circle.com (Stellar testnet), then pnpm dev.`);
