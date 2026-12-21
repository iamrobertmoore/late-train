// Pays for one answer with x402 and prints it, with the settlement transaction.
//
//   AGENT_SECRET=$(stellar keys secret agent-demo) node dist/pay.js "gb-rail:arr:<rid>:<CRS>"
//
// AGENT_SECRET is a testnet key holding testnet USDC. It is read from the environment
// and used only to sign the payment's auth entry; it is never printed or stored.
import { x402Client, x402HTTPClient } from "@x402/core/client";
import { createEd25519Signer } from "@x402/stellar";
import { ExactStellarScheme } from "@x402/stellar/exact/client";

const secret = process.env.AGENT_SECRET;
if (!secret) {
  console.error("Set AGENT_SECRET to a testnet secret key that holds testnet USDC.");
  process.exit(1);
}
const base = (process.env.API_URL || "http://localhost:4021").replace(/\/+$/, "");
const arg = process.argv[2] || "check:market:2026-12-21:1";
const query = /^[0-9a-f]{64}$/i.test(arg) ? `event=${arg}` : `subject=${encodeURIComponent(arg)}`;
const url = `${base}/v1/late?${query}`;

const signer = createEd25519Signer(secret, "stellar:testnet");
// The SDK's default spend controls stay on: default assets only, at most $1 a payment.
const http = new x402HTTPClient(new x402Client().register("stellar:*", new ExactStellarScheme(signer)));

console.log(`GET ${url}`);
const first = await fetch(url);
if (first.status !== 402) {
  console.log(`no payment asked (${first.status}):`, await first.text());
  process.exit(first.ok ? 0 : 1);
}
const required = http.getPaymentRequiredResponse((n) => first.headers.get(n), await first.json().catch(() => undefined));
const offer = required.accepts[0];
console.log(`402: pay ${offer.amount} units of ${offer.asset} to ${offer.payTo} on ${offer.network}`);

const payload = await http.createPaymentPayload(required);
const paid = await fetch(url, { headers: http.encodePaymentSignatureHeader(payload) });
const body = await paid.text();
if (!paid.ok) {
  console.error(`payment or request failed (${paid.status}): ${body}`);
  process.exit(1);
}
const settled = http.getPaymentSettleResponse((n) => paid.headers.get(n));
console.log(`paid: tx ${settled.transaction} https://stellar.expert/explorer/testnet/tx/${settled.transaction}`);
console.log(JSON.stringify(JSON.parse(body), null, 2));
