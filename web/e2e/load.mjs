// How long a first visit takes to show each screen, and how many RPC calls it makes.
// Usage: node e2e/load.mjs [baseUrl]
import puppeteer from "puppeteer-core";
const BASE = process.argv[2] ?? "http://localhost:5173";
const browser = await puppeteer.launch({ executablePath: process.env.CHROME ?? "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome", headless: true });
const one = async ([hash, sel]) => {
  const ctx = await browser.createBrowserContext();
  const page = await ctx.newPage();
  await page.setViewport({ width: 1440, height: 900 });
  const calls = {}; let failed = 0;
  page.on("request", (r) => { if (r.url().includes("soroban") && r.method() === "POST") { let m = "?"; try { m = JSON.parse(r.postData()).method; } catch {} calls[m] = (calls[m] ?? 0) + 1; } });
  page.on("response", (r) => { if (r.status() >= 400) failed++; });
  page.on("pageerror", (e) => console.log(hash, "page error", e.message));
  const t = Date.now();
  await page.goto(`${BASE}/${hash}`, { waitUntil: "domcontentloaded" });
  const ok = await page.waitForFunction((s) => document.querySelectorAll(s).length > 0, { timeout: 45000 }, sel).then(() => true, () => false);
  console.log(hash || "#/", ok ? `${((Date.now() - t) / 1000).toFixed(1)} s` : "NOT SHOWN in 45 s", JSON.stringify(calls), `failed ${failed}`);
  await ctx.close();
};
for (const s of [["", "table tbody tr"], ["#/record", ".rec__tx"], ["#/pay", "form"], ["#/pool", "dl"]]) await one(s);
await browser.close();
