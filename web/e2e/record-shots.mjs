// Screenshots of the record (#/record, read from testnet) and the replay mid-evening, at 1440x900.
// Usage: node e2e/record-shots.mjs <baseUrl> <dir>
import puppeteer from "puppeteer-core";
import path from "node:path";

const [BASE = "http://localhost:5178", DIR = "."] = process.argv.slice(2);
const CHROME = process.env.CHROME ?? "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome";
const browser = await puppeteer.launch({ executablePath: CHROME, headless: true, args: ["--no-first-run"] });
const page = await browser.newPage();
await page.setViewport({ width: 1440, height: 900 });
const wait = (ms) => new Promise((r) => setTimeout(r, ms));
const problems = [];

await page.goto(`${BASE}/#/record`, { waitUntil: "domcontentloaded" });
await page.waitForFunction(() => document.querySelectorAll("[data-region=trains] tr.row:not(.row--note)").length > 0, { timeout: 60_000 });
await wait(500);
const rows = await page.$$eval("[data-region=trains] tr.row:not(.row--note)", (els) => els.length);
if (rows < 10) problems.push(`record: only ${rows} trains`);
await page.screenshot({ path: path.join(DIR, "record-1440.png") });

await page.goto("about:blank");
await page.goto(`${BASE}/#/replay?at=18:25:30&speed=1`, { waitUntil: "domcontentloaded" });
await page.waitForSelector(".replay__ctl");
await wait(2500);
if ((await page.$eval("[data-replay=toggle]", (b) => b.textContent)) === "Pause") await page.click("[data-replay=toggle]");
await wait(800);
const prices = await page.$$eval(".price-rec--late", (els) => new Set(els.map((e) => e.textContent)).size);
if (prices < 3) problems.push(`replay: ${prices} different late prices on screen`);
await page.screenshot({ path: path.join(DIR, "replay-v2-1440.png") });

await browser.close();
if (problems.length) {
  console.error(problems.join("\n"));
  process.exit(1);
}
console.log(`record: ${rows} trains; replay: ${prices} different late prices on screen`);
