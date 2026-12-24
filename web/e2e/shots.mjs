// Screenshots of the board, a market and the pool at the widths the layout is checked at.
// Usage: node e2e/shots.mjs <baseUrl> <dir> [prefix]
import puppeteer from "puppeteer-core";
import path from "node:path";

const [BASE = "http://localhost:5173", DIR = ".", PREFIX = "passkey"] = process.argv.slice(2);
const CHROME = process.env.CHROME ?? "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome";
const browser = await puppeteer.launch({ executablePath: CHROME, headless: true, args: ["--no-first-run"] });
const page = await browser.newPage();
const ready = () => page.waitForFunction(() => !document.querySelector(".row--skeleton") && !/Reading the market contract/.test(document.querySelector("main")?.innerText ?? ""), { timeout: 60_000 });
for (const [w, h] of [[1024, 768], [1280, 800], [1440, 900], [390, 844]]) {
  await page.setViewport({ width: w, height: h });
  await page.goto(`${BASE}/#/`, { waitUntil: "networkidle0" });
  await ready();
  await new Promise((r) => setTimeout(r, 2500));
  await page.screenshot({ path: path.join(DIR, `${PREFIX}-board-${w}x${h}.png`) });
  const market = await page.$$eval(".board tr[data-state=open]", (rs) => rs.at(-1)?.dataset.id);
  if (market) {
    await page.goto(`${BASE}/#/market/${market}`, { waitUntil: "networkidle0" });
    await ready();
    await new Promise((r) => setTimeout(r, 1500));
    await page.screenshot({ path: path.join(DIR, `${PREFIX}-market-${w}x${h}.png`) });
  }
}
await browser.close();
