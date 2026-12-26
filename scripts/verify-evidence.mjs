#!/usr/bin/env node
// Checks every testnet transaction the README and docs/EVIDENCE.md cite.
//
// Finds each 64-hex transaction hash in those files, looks it up on Horizon (testnet), and
// prints whether it succeeded and when its ledger closed. Exits 1 if any hash is missing
// from the network or its transaction failed.
//
// Usage: node scripts/verify-evidence.mjs [file ...]  (default README.md docs/EVIDENCE.md; needs Node 18+)
//        HORIZON=https://horizon-testnet.stellar.org node scripts/verify-evidence.mjs
import { readFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const root = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const args = process.argv.slice(2);
const names = args.length ? args : ["README.md", "docs/EVIDENCE.md"];
const horizon = (process.env.HORIZON ?? "https://horizon-testnet.stellar.org").replace(/\/$/, "");

const text = names.map((n) => readFileSync(resolve(root, n), "utf8")).join("\n");
const hashes = [...new Set((text.match(/(?<![0-9a-fA-F])[0-9a-fA-F]{64}(?![0-9a-fA-F])/g) ?? []).map((h) => h.toLowerCase()))];
if (hashes.length === 0) {
  console.error(`No transaction hashes found in ${names.join(" or ")}`);
  process.exit(1);
}

async function check(hash) {
  for (let attempt = 1; ; attempt++) {
    try {
      const res = await fetch(`${horizon}/transactions/${hash}`);
      if (res.status === 404) return { hash, found: false };
      if (res.status === 429 && attempt < 5) {
        await new Promise((r) => setTimeout(r, 1000 * attempt));
        continue;
      }
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      const tx = await res.json();
      return { hash, found: true, successful: tx.successful === true, ledger: tx.ledger, at: tx.created_at };
    } catch (err) {
      if (attempt >= 3) return { hash, found: false, error: String(err.message ?? err) };
      await new Promise((r) => setTimeout(r, 1000 * attempt));
    }
  }
}

const results = [];
for (let i = 0; i < hashes.length; i += 5) {
  results.push(...(await Promise.all(hashes.slice(i, i + 5).map(check))));
}

console.log(`${hashes.length} transaction hashes in ${names.join(" and ")}, checked on ${horizon}\n`);
console.log(`${"hash".padEnd(64)}  successful  ledger     ledger closed (UTC)`);
let bad = 0;
for (const r of results) {
  if (!r.found) {
    bad++;
    console.log(`${r.hash}  MISSING     ${r.error ?? "not found on this network"}`);
  } else {
    if (!r.successful) bad++;
    console.log(`${r.hash}  ${(r.successful ? "yes" : "NO").padEnd(10)}  ${String(r.ledger).padEnd(9)}  ${r.at}`);
  }
}
console.log(bad === 0 ? `\nAll ${results.length} transactions found and successful.` : `\n${bad} of ${results.length} missing or failed.`);
process.exit(bad === 0 ? 0 : 1);
