// Screenshots of the replay: the board mid-evening, the moment a late train settles, a market's oracle panel,
// and the end, at desktop and phone widths. Also checks the label is on every screen and nothing can be backed.
// Usage: node e2e/replay-shots.mjs <baseUrl> <dir> [prefix]
import puppeteer from "puppeteer-core";
import path from "node:path";

const [BASE = "http://localhost:5176", DIR = ".", PREFIX = "replay"] = process.argv.slice(2);
const CHROME = process.env.CHROME ?? "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome";
const LABEL = "Replay of real trains recorded on 21 Dec 2026";
const browser = await puppeteer.launch({ executablePath: CHROME, headless: true, args: ["--no-first-run"] });
const page = await browser.newPage();
const wait = (ms) => new Promise((r) => setTimeout(r, ms));
const problems = [];

async function check(name) {
  const text = await page.$eval("main", (m) => m.innerText);
  if (!text.includes(LABEL)) problems.push(`${name}: no replay label`);
  const live = await page.$$eval("main .price-btn, main form[data-stake]", (els) => els.length);
  if (live) problems.push(`${name}: ${live} live stake controls`);
}

async function shot(name, hash, { settle = 1800, pause = true } = {}) {
  await page.goto("about:blank");
  await page.goto(`${BASE}/${hash}`, { waitUntil: "domcontentloaded" });
  await page.waitForSelector(".replay__ctl", { timeout: 30_000 });
  await wait(settle);
  if (pause) {
    const label = await page.$eval("[data-replay=toggle]", (b) => b.textContent);
    if (label === "Pause") await page.click("[data-replay=toggle]");
  }
  await wait(300);
  await check(name);
  await page.screenshot({ path: path.join(DIR, `${PREFIX}-${name}.png`) });
}

for (const [w, h] of [[1440, 900], [390, 844]]) {
  await page.setViewport({ width: w, height: h });
  const size = `${w}x${h}`;
  await shot(`board-1825-${size}`, "#/replay?at=18:25&speed=20");
  await shot(`board-late-${size}`, "#/replay?at=18:02:50&speed=1", { settle: 4000 });
  await shot(`market-${size}`, "#/replay/market/37?at=18:03:10&speed=1", { settle: 800 });
  await shot(`end-${size}`, "#/replay?at=18:57&speed=20", { settle: 800, pause: false });
}

// Reduced motion: rows change state with no write-in.
await page.emulateMediaFeatures([{ name: "prefers-reduced-motion", value: "reduce" }]);
await page.setViewport({ width: 1440, height: 900 });
await page.goto("about:blank");
await page.goto(`${BASE}/#/replay?at=18:02:50&speed=1`, { waitUntil: "domcontentloaded" });
await page.waitForSelector(".replay__ctl");
await wait(3500);
const anim = await page.$$eval(".paid__line", (els) => els.map((e) => getComputedStyle(e).animationName));
if (anim.some((a) => a !== "none")) problems.push(`reduced motion: animation ${anim.join(",")}`);
await page.screenshot({ path: path.join(DIR, `${PREFIX}-reduced-motion-1440x900.png`) });

await browser.close();
if (problems.length) {
  console.error(problems.join("\n"));
  process.exit(1);
}
console.log("replay screens: label on every screen, no live stake controls, reduced motion still");
