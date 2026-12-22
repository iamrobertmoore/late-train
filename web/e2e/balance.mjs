// A payout must show in the account bar without a reload. Uses a made-up test account and answers its balance
// reads itself: $0.00 with everything staked, then $0.37 as if a train had just paid. Nothing is sent anywhere.
// Usage: node e2e/balance.mjs [baseUrl]
import { createRequire } from "node:module";
import puppeteer from "puppeteer-core";
const { Keypair } = createRequire(import.meta.url)("@stellar/stellar-sdk");

const BASE = process.argv[2] ?? "http://localhost:5173";
const CHROME = process.env.CHROME ?? "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome";
const USDC = "GBBD47IF6LWK7P7MDEVSCWR7DPUWV3NY3DTQEVFL4NAT4AQH3ZLLFLA5";
const kp = Keypair.random();
let balance = "0.0000000";
const browser = await puppeteer.launch({ executablePath: CHROME, headless: true, args: ["--no-first-run"] });
let ok = false;
try {
  const page = await browser.newPage();
  await page.evaluateOnNewDocument((s) => localStorage.setItem("late-train:test-account", s), kp.secret());
  await page.setRequestInterception(true);
  page.on("request", (r) => {
    if (!r.url().includes(`/accounts/${kp.publicKey()}`)) return void r.continue();
    void r.respond({
      status: 200,
      contentType: "application/json",
      headers: { "access-control-allow-origin": "*", "access-control-allow-headers": "*" },
      body: JSON.stringify({ id: kp.publicKey(), account_id: kp.publicKey(), sequence: "1", balances: [{ asset_type: "credit_alphanum4", asset_code: "USDC", asset_issuer: USDC, balance }, { asset_type: "native", balance: "100.0" }] }),
    });
  });
  await page.goto(`${BASE}/#/`, { waitUntil: "domcontentloaded" });
  const bar = () => page.$eval("#account", (e) => e.innerText.replace(/\s+/g, " "));
  await page.waitForFunction(() => /\$0\.00 USDC/.test(document.querySelector("#account").innerText), { timeout: 30_000 });
  console.log("before:", await bar());
  balance = "0.3652300";
  await page.waitForFunction(() => /\$0\.37 USDC/.test(document.querySelector("#account").innerText), { timeout: 40_000 });
  console.log("after: ", await bar());
  ok = true;
} catch (e) {
  console.log("FAIL", e.message);
} finally {
  await browser.close();
}
process.exit(ok ? 0 : 1);
