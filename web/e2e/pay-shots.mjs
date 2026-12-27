// Screenshots of Pay on arrival at 1440x900 and 390x844: the form filled in and scrolled to its terms line,
// and a deal page. Signed out, so it needs no keys.
// Usage: node e2e/pay-shots.mjs <baseUrl> <dir> <recipient> [dealId]
import puppeteer from "puppeteer-core";
import path from "node:path";

const [BASE = "http://localhost:5173", DIR = ".", RECIPIENT, DEAL] = process.argv.slice(2);
if (!RECIPIENT) throw new Error("usage: node e2e/pay-shots.mjs <baseUrl> <dir> <recipient> [dealId]");
const CHROME = process.env.CHROME ?? "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome";
const browser = await puppeteer.launch({ executablePath: CHROME, headless: true, args: ["--no-first-run"] });
const page = await browser.newPage();
const pause = (ms) => new Promise((r) => setTimeout(r, ms));

for (const [w, h] of [[1440, 900], [390, 844]]) {
  await page.setViewport({ width: w, height: h });
  await page.goto("about:blank");
  await page.goto(`${BASE}/#/pay`, { waitUntil: "networkidle0" });
  await page.waitForFunction(() => document.querySelector(".pick label") || /No train is open/.test(document.querySelector("main")?.innerText ?? ""), { timeout: 60_000 });
  await pause(1000);
  await page.screenshot({ path: path.join(DIR, `pay-${w}x${h}.png`) });
  const first = await page.$(".pick label");
  if (first) {
    await first.click();
    await page.click("label[for=payto-other]");
    await page.$eval("#pay-to", (el) => {
      el.value = "";
      el.dispatchEvent(new Event("input", { bubbles: true }));
    });
    await page.type("#pay-to", RECIPIENT);
    await page.$eval("#pay-to", (el) => el.blur());
    await pause(500);
    await page.$eval("[data-terms]", (el) => el.scrollIntoView({ block: "center" }));
    await pause(500);
    await page.screenshot({ path: path.join(DIR, `pay-terms-${w}x${h}.png`) });
  }
  if (DEAL) {
    await page.goto(`${BASE}/#/pay/${DEAL}`, { waitUntil: "networkidle0" });
    await page.waitForSelector("[data-deal-state]", { timeout: 60_000 });
    await pause(8000);
    await page.screenshot({ path: path.join(DIR, `pay-deal-${DEAL}-${w}x${h}.png`) });
  }
}
await browser.close();
