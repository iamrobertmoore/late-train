// Checks the main screens for horizontal overflow at every width from 360 to 1600.
// Usage: node e2e/widths.mjs [baseUrl]   (dev server running; default http://localhost:5173)
import puppeteer from "puppeteer-core";

const BASE = process.argv[2] ?? "http://localhost:5173";
const CHROME = process.env.CHROME ?? "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome";
const browser = await puppeteer.launch({ executablePath: CHROME, headless: true, args: ["--no-first-run"] });
const page = await browser.newPage();
const bad = [];
for (const route of ["#/", "#/pool", "#/market/0", "#/pay", "#/ask", "#/pay/11", "#/record"]) {
  await page.setViewport({ width: 1280, height: 800 });
  await page.goto(`${BASE}/${route}`, { waitUntil: "networkidle0" });
  await page.waitForFunction(() => !document.querySelector(".row--skeleton") && !/Reading the market/.test(document.body.innerText), { timeout: 60_000 }).catch(() => {});
  for (let w = 360; w <= 1600; w += 20) {
    await page.setViewport({ width: w, height: 800 });
    const r = await page.evaluate(() => {
      const over = [];
      for (const el of document.querySelectorAll(".board, .panel, .bar .container, .dep-btn, .price-rec, main, form.pay")) {
        if (el.scrollWidth > el.clientWidth + 1) over.push(`${el.className || el.tagName} ${el.scrollWidth}>${el.clientWidth}`);
      }
      const doc = document.documentElement.scrollWidth > window.innerWidth + 1;
      return { over, doc };
    });
    if (r.over.length || r.doc) bad.push(`${route} ${w}px: ${r.over.join(", ")}${r.doc ? " (page)" : ""}`);
  }
}
console.log(bad.length ? bad.join("\n") : "no overflow from 360 to 1600 px");
await browser.close();
process.exit(bad.length ? 1 : 0);
