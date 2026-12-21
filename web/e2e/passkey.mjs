// Drives the site's passkey flow in headless Chrome with a CDP virtual authenticator (no person, no Touch ID):
// sign in (create the smart account), the USDC drip, back an open market, deposit and withdraw in the pool,
// then reload and check the account restores. Reads each transaction's fee payer from RPC.
// Usage: node e2e/passkey.mjs [baseUrl] [outFile] [shotsDir]   (dev server running with the sponsor and drip keys)
import puppeteer from "puppeteer-core";
import { writeFileSync } from "node:fs";
import path from "node:path";
import { rpc, TransactionBuilder, Networks } from "sdk17";

const BASE = process.argv[2] ?? "http://localhost:5175";
const OUT = process.argv[3];
const SHOTS = process.argv[4];
const CHROME = process.env.CHROME ?? "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome";
const STAKE = process.env.STAKE ?? "0.20";
const server = new rpc.Server("https://soroban-testnet.stellar.org");
const log = (...a) => console.log("[e2e]", ...a);

const browser = await puppeteer.launch({ executablePath: CHROME, headless: true, args: ["--no-first-run"] });
const page = await browser.newPage();
await page.setViewport({ width: 1280, height: 800 });
page.on("pageerror", (e) => log("page error", e.message));
const cdp = await page.createCDPSession();
await cdp.send("WebAuthn.enable");
const { authenticatorId } = await cdp.send("WebAuthn.addVirtualAuthenticator", {
  options: { protocol: "ctap2", transport: "internal", hasResidentKey: true, hasUserVerification: true, isUserVerified: true, automaticPresenceSimulation: true },
});

// Every status line and every "last tx" link the page shows, in order, so the run proves each state appeared.
await page.evaluateOnNewDocument(() => {
  window.__seen = [];
  const note = (kind, text) => {
    const last = window.__seen[window.__seen.length - 1];
    if (text && !(last && last.kind === kind && last.text === text)) window.__seen.push({ kind, text, at: Date.now() });
  };
  new MutationObserver(() => {
    for (const el of document.querySelectorAll("[data-setup]")) note("setup", el.textContent.trim());
    for (const el of document.querySelectorAll("[data-last-tx]")) note("tx", `${el.closest("div")?.querySelector("dt")?.textContent}: ${el.dataset.lastTx}`);
    for (const el of document.querySelectorAll("[data-result], [data-lp-note]")) note("action", el.textContent.trim());
  }).observe(document, { subtree: true, childList: true, characterData: true });
});

const shot = async (name) => {
  if (!SHOTS) return;
  const file = path.join(SHOTS, `passkey-${name}.png`);
  await page.screenshot({ path: file });
  log("screenshot", file);
};
const seen = () => page.evaluate(() => window.__seen);
const txOf = (label, list) => list.filter((s) => s.kind === "tx" && s.text.startsWith(label)).map((s) => s.text.split(": ")[1]).at(-1);

const out = { base: BASE, startedAt: new Date().toISOString(), steps: {} };

// 1. Signed out: the passkey is the first choice.
await page.goto(`${BASE}/#/`, { waitUntil: "networkidle0" });
await page.waitForSelector("#account [data-act=signin]");
await page.waitForFunction(() => document.querySelectorAll(".board .price-btn").length > 0, { timeout: 60 * 60_000, polling: 5000 });
await shot("signed-out");

// 2. Create the account: one registration ceremony, the deploy through the relay, then the drip.
await page.click("#account [data-act=signin]");
await page.waitForSelector("#account [data-balance]", { timeout: 240_000 });
const address = await page.$eval("#account [data-address]", (a) => a.dataset.address);
let s = await seen();
out.account = address;
out.steps.create = { hash: txOf("Account created", s) };
out.steps.drip = { hash: txOf("USDC drip", s) };
out.passkey = (await cdp.send("WebAuthn.getCredentials", { authenticatorId })).credentials.map((c) => ({ rpId: c.rpId, resident: c.isResidentCredential }));
log("account", address, out.steps);
await shot("signed-in");

// 3. Back the open train that closes last, so it stays open for the run.
const href = await page.$$eval(".board tr[data-state=open] .price-btn--late", (as) => as.at(-1)?.getAttribute("href"));
if (!href) throw new Error("no open market on the board");
out.market = Number(/market\/(\d+)/.exec(href)[1]);
await page.goto(`${BASE}/${href}`, { waitUntil: "networkidle0" });
await page.waitForSelector("[data-stake] [data-go]", { timeout: 60_000 });
await page.$eval("#amount", (el, v) => {
  el.value = v;
  el.dispatchEvent(new Event("input", { bubbles: true }));
}, STAKE);
await page.click("[data-stake] [data-go]");
await page.waitForFunction(() => /^Done|refused|closed|not /i.test(document.querySelector("[data-result]")?.textContent ?? ""), { timeout: 240_000 });
const backText = await page.$eval("[data-result]", (el) => el.textContent);
const backHash = await page.$eval("[data-result] a.tx", (a) => a.href.split("/").at(-1)).catch(() => undefined);
out.steps.back = { market: out.market, stake: STAKE, text: backText, hash: backHash };
log("back", out.steps.back);
await new Promise((r) => setTimeout(r, 4000));
await shot("backed");

// 4. Pool: deposit 0.10, then withdraw 0.05.
await page.goto(`${BASE}/#/pool`, { waitUntil: "networkidle0" });
for (const [act, amount] of [["deposit", "0.10"], ["withdraw", "0.05"]]) {
  await page.waitForSelector("[data-lp] button[value=deposit]:not([disabled])", { timeout: 60_000 });
  const before = await page.$eval("[data-lp-note]", (el) => el.textContent);
  await page.$eval("#lp-amount", (el, v) => (el.value = v), amount);
  await page.click(`[data-lp] button[value=${act}]`);
  await page.waitForFunction(
    (b) => {
      const t = document.querySelector("[data-lp-note]")?.textContent ?? "";
      return t !== b && /^Done|refused|not |Type an|closed/i.test(t);
    },
    { timeout: 240_000 },
    before,
  );
  const text = await page.$eval("[data-lp-note]", (el) => el.textContent);
  const hash = await page.$eval("[data-lp-note] a.tx", (a) => a.href.split("/").at(-1)).catch(() => undefined);
  out.steps[act] = { amount, text, hash };
  log(act, out.steps[act]);
  if (act === "deposit") await new Promise((r) => setTimeout(r, 4000)).then(() => shot("pool"));
}

// 5. Return visit: the account restores without a prompt.
await page.goto(`${BASE}/#/`, { waitUntil: "networkidle0" });
await page.waitForSelector("#account [data-address]", { timeout: 60_000 });
out.steps.restore = { address: await page.$eval("#account [data-address]", (a) => a.dataset.address) };
out.steps.restore.ok = out.steps.restore.address === address;
out.states = (await seen()).map((x) => `${x.kind}: ${x.text}`);

// 6. Who paid: the envelope source and fee of each transaction, from RPC.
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

console.log(JSON.stringify(out, null, 2));
if (OUT) writeFileSync(OUT, JSON.stringify(out, null, 2));
await browser.close();
const ok = ["create", "back", "deposit", "withdraw"].every((k) => out.steps[k]?.chain?.status === "SUCCESS") && out.steps.restore.ok;
process.exit(ok ? 0 : 1);
