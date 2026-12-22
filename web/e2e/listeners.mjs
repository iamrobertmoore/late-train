// One press must do one thing. Walks through several screens without a reload, then counts the handlers attached
// to <main>: more than one submit handler would send a stake for every train opened before.
// Usage: node e2e/listeners.mjs [baseUrl]   (no sign-in, nothing sent)
import puppeteer from "puppeteer-core";

const BASE = process.argv[2] ?? "http://localhost:5173";
const CHROME = process.env.CHROME ?? "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome";
const browser = await puppeteer.launch({ executablePath: CHROME, headless: true, args: ["--no-first-run"] });
let bad = 0;
try {
  const page = await browser.newPage();
  const cdp = await page.createCDPSession();
  await page.goto(`${BASE}/#/`, { waitUntil: "domcontentloaded" });
  await page.waitForSelector("#main h1");
  for (const hash of ["#/market/1", "#/market/2", "#/pay", "#/pool", "#/pay/0", "#/", "#/market/3"]) {
    await page.evaluate((h) => { location.hash = h; }, hash);
    await new Promise((r) => setTimeout(r, 400));
    const { result } = await cdp.send("Runtime.evaluate", { expression: 'document.querySelector("#main")' });
    const { listeners } = await cdp.send("DOMDebugger.getEventListeners", { objectId: result.objectId });
    const count = (type) => listeners.filter((l) => l.type === type).length;
    const ok = count("submit") <= 1 && count("click") <= 1;
    if (!ok) bad++;
    console.log(`${ok ? "ok  " : "FAIL"} ${hash}: ${count("submit")} submit, ${count("click")} click`);
  }
} finally {
  await browser.close();
}
console.log(bad ? `${bad} screens keep handlers from earlier screens` : "every screen has its own handlers only");
process.exit(bad ? 1 : 0);
