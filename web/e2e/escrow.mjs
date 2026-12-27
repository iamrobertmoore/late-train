// Pay on arrival, end to end in headless Chrome with a CDP virtual authenticator (no person, no Touch ID):
// sign in with a passkey (new smart account, USDC drip), lock testnet USDC on a real open train for a
// recipient, wait for the train to arrive and the oracle to decide, then press Release and read who was paid.
// Reads each transaction's fee payer from RPC.
// Usage: node e2e/escrow.mjs <recipient> [baseUrl] [outFile] [shotsDir]   (dev server running with the sponsor and drip keys)
// DEAL=<id> skips the sign-in and lock and picks up an existing deal at the wait and release.
import puppeteer from "puppeteer-core";
import { writeFileSync } from "node:fs";
import path from "node:path";
import { rpc, TransactionBuilder, Networks } from "sdk17";

const RECIPIENT = process.argv[2];
const BASE = process.argv[3] ?? "http://localhost:5173";
const OUT = process.argv[4];
const SHOTS = process.argv[5];
const CHROME = process.env.CHROME ?? "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome";
const AMOUNT = process.env.AMOUNT ?? "0.20";
const MINUTES = process.env.MINUTES ?? "10";
/** Skip trains that close sooner than this, so signing finishes while the train is open. */
const LEAD_S = Number(process.env.LEAD_S ?? 120);
const server = new rpc.Server("https://soroban-testnet.stellar.org");
const log = (...a) => console.log(`[e2e ${new Date().toISOString().slice(11, 19)}]`, ...a);
if (!RECIPIENT) throw new Error("usage: node e2e/escrow.mjs <recipient G or C> [baseUrl] [outFile] [shotsDir]");

const browser = await puppeteer.launch({ executablePath: CHROME, headless: true, args: ["--no-first-run"], protocolTimeout: 600_000 });
const page = await browser.newPage();
await page.setViewport({ width: 1440, height: 900 });
page.on("pageerror", (e) => log("page error", e.message));
const cdp = await page.createCDPSession();
await cdp.send("WebAuthn.enable");
await cdp.send("WebAuthn.addVirtualAuthenticator", {
  options: { protocol: "ctap2", transport: "internal", hasResidentKey: true, hasUserVerification: true, isUserVerified: true, automaticPresenceSimulation: true },
});

const shot = async (name, sizes = [[1440, 900], [390, 844]]) => {
  if (!SHOTS) return;
  for (const [w, h] of sizes) {
    await page.setViewport({ width: w, height: h });
    await new Promise((r) => setTimeout(r, 600));
    const file = path.join(SHOTS, `pay-${name}-${w}.png`);
    await page.screenshot({ path: file });
    log("screenshot", file);
  }
  await page.setViewport({ width: 1440, height: 900 });
};
const out = { base: BASE, recipient: RECIPIENT, amount: AMOUNT, minutes: MINUTES, startedAt: new Date().toISOString(), steps: {} };
const save = () => OUT && writeFileSync(OUT, JSON.stringify(out, null, 2));

/** Polls `fn` in the page from Node until it returns something truthy; survives page reloads. */
async function until(fn, timeoutMs, everyMs = 10_000, arg) {
  const end = Date.now() + timeoutMs;
  for (;;) {
    const v = await page.evaluate(fn, arg).catch(() => undefined);
    if (v) return v;
    if (Date.now() > end) throw new Error(`timed out after ${timeoutMs / 60_000} min`);
    await new Promise((r) => setTimeout(r, everyMs));
  }
}

if (process.env.DEAL) {
  out.deal = Number(process.env.DEAL);
  await page.goto(`${BASE}/#/pay/${out.deal}`, { waitUntil: "networkidle0" });
} else {
// 1. Sign in: one registration ceremony, the account deploy through the relay, then the drip.
await page.goto(`${BASE}/#/pay`, { waitUntil: "networkidle0" });
await page.waitForSelector("#account [data-act=signin]");
await page.click("#account [data-act=signin]");
await page.waitForSelector("#account [data-balance]", { timeout: 240_000 });
out.account = await page.$eval("#account [data-address]", (a) => a.dataset.address);
log("account", out.account);

// 2. Pick the soonest real train that stays open long enough to sign.
out.train = await until(
  (lead) => {
    const now = Date.now() / 1000;
    const label = [...document.querySelectorAll(".pick label[data-closes]")].find((l) => Number(l.dataset.closes) - now >= lead);
    return label ? { id: label.htmlFor.replace("train-", ""), text: label.textContent.replace(/\s+/g, " ").trim() } : false;
  },
  60 * 60_000,
  5000,
  LEAD_S,
);
out.market = Number(out.train.id);
log("train", out.train);
await page.click(`label[for=train-${out.market}]`);
const type = async (sel, v) => {
  await page.$eval(sel, (el) => (el.value = ""));
  await page.type(sel, v);
};
await page.click("label[for=payto-other]");
await type("#pay-to", RECIPIENT);
await type("#pay-amount", AMOUNT);
await type("#pay-minutes", MINUTES);
await page.waitForSelector("[data-pay] [data-go]:not([disabled])", { timeout: 30_000 });
out.terms = await page.$eval("[data-terms]", (el) => el.textContent);
log("terms", out.terms);
await shot("form");

// 3. Lock: one passkey prompt, the sponsor pays the fee, the page moves to the deal.
await page.click("[data-pay] [data-go]");
await page.waitForFunction(() => /^#\/pay\/\d+$/.test(location.hash) || /refused|not |closed|busy/i.test(document.querySelector("[data-result]")?.textContent ?? ""), { timeout: 240_000 });
if (!/^#\/pay\/\d+$/.test(await page.evaluate(() => location.hash))) throw new Error(await page.$eval("[data-result]", (el) => el.textContent));
out.deal = Number((await page.evaluate(() => location.hash)).split("/").at(-1));
out.steps.lock = { hash: await page.$eval("#account [data-last-tx]", (a) => a.dataset.lastTx).catch(() => undefined) };
log("locked deal", out.deal, out.steps.lock);
save();
await page.waitForSelector("[data-deal-state]", { timeout: 60_000 });
await new Promise((r) => setTimeout(r, 3000));
await shot("deal-waiting");
}

// 4. Wait for the train to arrive and the oracle to decide, then release.
const start = Date.now();
await until(() => !!document.querySelector("[data-release]") || /paid|refunded/.test(document.querySelector("[data-deal-state]")?.dataset.dealState ?? ""), 90 * 60_000);
out.waitedMinutes = Math.round((Date.now() - start) / 60_000);
out.decided = await page.$eval("[data-deal-state]", (el) => ({ state: el.dataset.dealState, text: el.textContent.replace(/\s+/g, " ").trim() }));
log("decided", out.decided);
await shot("deal-ready", [[1440, 900]]);
if (await page.$("[data-release]")) {
  await page.click("[data-release]");
  await page.waitForFunction(() => document.querySelector("[data-release-tx]") || /refused|not |already/i.test(document.querySelector("[data-release-note]")?.textContent ?? ""), { timeout: 240_000 });
}
out.steps.release = {
  hash: await page.$eval("[data-release-tx]", (el) => el.dataset.releaseTx).catch(() => undefined),
  paidTo: await page.$eval("[data-release-tx]", (el) => el.dataset.paidTo).catch(() => undefined),
  note: await page.$eval("[data-release-note]", (el) => el.textContent).catch(() => undefined),
};
log("release", out.steps.release);
await new Promise((r) => setTimeout(r, 4000));
await shot("deal-released");

// 5. Who paid each fee, and what release returned, from RPC.
for (const step of Object.values(out.steps)) {
  if (!step.hash) continue;
  const t = await server.getTransaction(step.hash);
  if (t.status !== "SUCCESS") {
    step.chain = { status: t.status };
    continue;
  }
  const tx = TransactionBuilder.fromXDR(t.envelopeXdr.toXDR("base64"), Networks.TESTNET);
  const fc = t.resultXdr.feeCharged;
  step.chain = { status: t.status, ledger: t.ledger, source: tx.source, feeCharged: String(typeof fc === "function" ? fc.call(t.resultXdr) : fc), explorer: `https://stellar.expert/explorer/testnet/tx/${step.hash}` };
}
out.finishedAt = new Date().toISOString();
console.log(JSON.stringify(out, null, 2));
save();
await browser.close();
process.exit(out.steps.lock?.chain?.status === "SUCCESS" && out.steps.release?.chain?.status === "SUCCESS" ? 0 : 1);
