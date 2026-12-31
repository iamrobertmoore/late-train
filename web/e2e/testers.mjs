// The things the first outside testers tripped over, checked in headless Chrome. Signs and sends nothing.
// Usage: node e2e/testers.mjs [baseUrl] [shotsDir]   (dev server running; default http://localhost:5173)
import puppeteer from "puppeteer-core";
import { Keypair } from "sdk17";

const BASE = process.argv[2] ?? "http://localhost:5173";
const SHOTS = process.argv[3];
const CHROME = process.env.CHROME ?? "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome";
const KEY = "late-train:test-account";
const browser = await puppeteer.launch({ executablePath: CHROME, headless: true, args: ["--no-first-run"] });
const bad = [];
const check = (name, ok, seen) => {
  console.log(ok ? "ok  " : "FAIL", name, ok ? "" : JSON.stringify(seen));
  if (!ok) bad.push(name);
};
const text = (p, sel) => p.$eval(sel, (e) => e.textContent.trim()).catch(() => "");
const shot = async (p, name) => SHOTS && p.screenshot({ path: `${SHOTS}/${name}.png`, fullPage: true });
const open = async (ctx, hash, w = 1280, h = 800) => {
  const p = await ctx.newPage();
  p.on("pageerror", (e) => check(`no page error on ${hash}`, false, e.message));
  await p.setViewport({ width: w, height: h });
  await p.goto(`${BASE}/${hash}`, { waitUntil: "domcontentloaded" });
  return p;
};

async function deposit() {
  const ctx = await browser.createBrowserContext();
  const p = await open(ctx, "#/pay");
  await p.waitForSelector("[name=train], .pay > .result", { timeout: 60_000 });
  check("the address box is out of the way", await p.$eval("[data-other]", (e) => e.hidden));
  const trains = await p.$$eval("[name=train]", (l) => l.map((e) => e.id));
  if (trains.length === 0) return console.log("     no train is open, so the form checks were skipped"), ctx.close();
  await shot(p, "pay");
  const last = trains.at(-1);
  await p.evaluate((id) => document.getElementById(id).click(), last);
  const terms = await text(p, "[data-terms]");
  check("the summary says from, to and when", /if the \d\d:\d\d from .+ to .+ arrives/.test(terms) && terms.startsWith("Pays the practice venue"), terms);
  await p.click("[data-act=practice]");
  check("a practice booking keeps the train already picked", await p.$eval(`#${last}`, (e) => e.checked));
  for (const [typed, words] of [["0.001", /least.*\$0\.01/], ["0.155", /whole cents/]]) {
    await p.$eval("#pay-amount", (e) => (e.value = ""));
    await p.type("#pay-amount", typed);
    const said = await text(p, "[data-region=form]");
    check(`${typed} is refused in words, once`, (said.match(new RegExp(words, "g")) ?? []).length === 1, said.slice(-500));
    check("the summary says which box to look at", /once the deposit is right\.$/.test(await text(p, "[data-terms]")), await text(p, "[data-terms]"));
  }
  await p.click("label[for=payto-other]");
  check("someone else asks for an address", !(await p.$eval("[data-other]", (e) => e.hidden)));
  // Put the page's clock past the closing time: the train leaves the list and the page says so.
  await p.evaluate(() => { const real = Date.now; Date.now = () => real() + 30 * 3600_000; });
  const closed = await p.waitForFunction(() => /closed at \d\d:\d\d/.test(document.querySelector("[data-terms]")?.textContent ?? ""), { timeout: 25_000 }).then(() => true, () => false);
  check("a train that closes says so", closed, await text(p, "[data-terms]"));
  await shot(p, "pay-closed");
  await ctx.close();
}

async function twoTabs() {
  const ctx = await browser.createBrowserContext();
  const [one, two] = [Keypair.random(), Keypair.random()];
  const a = await open(ctx, "#/pay");
  await a.evaluate((k, s) => localStorage.setItem(k, s), KEY, one.secret());
  await a.reload();
  await a.waitForFunction((g) => document.querySelector("#account [data-address]")?.dataset.address === g, { timeout: 30_000 }, one.publicKey());
  const b = await open(ctx, "#/");
  await b.evaluate((k, s) => localStorage.setItem(k, s), KEY, two.secret());
  const told = await a.waitForFunction(() => /changed in another tab/.test(document.querySelector("#account").textContent), { timeout: 10_000 }).then(() => true, () => false);
  check("an older tab says the account changed", told, await text(a, "#account"));
  check("and cannot pay until someone agrees", !(await a.$("[data-go]")) && /Use this account/.test(await text(a, "[data-region=form]")));
  await shot(a, "account-changed");
  // The way it happened to a tester: the other tab forgets the account first, then makes a new one.
  const c = await open(ctx, "#/pay");
  await c.waitForFunction((g) => document.querySelector("#account [data-address]")?.dataset.address === g, { timeout: 30_000 }, two.publicKey());
  await b.evaluate((k) => localStorage.removeItem(k), KEY);
  await c.waitForFunction(() => !document.querySelector("#account [data-address]"), { timeout: 10_000 });
  await b.evaluate((k, s) => localStorage.setItem(k, s), KEY, Keypair.random().secret());
  const toldToo = await c.waitForFunction(() => /changed in another tab/.test(document.querySelector("#account").textContent), { timeout: 10_000 }).then(() => true, () => false);
  check("it says so when the old account was forgotten first", toldToo && !(await c.$("[data-go]")), await text(c, "#account"));
  await ctx.close();
}

async function noAnswer() {
  const ctx = await browser.createBrowserContext();
  const p = await open(ctx, "#/pay/14");
  await p.waitForFunction(() => /turned down/.test(document.querySelector("[data-region=oracle]")?.textContent ?? ""), { timeout: 40_000 }).catch(() => {});
  const t = await text(p, "[data-region=oracle]");
  check("a deposit that never got an answer says why", /61 s apart, limit 60 s/.test(t) && !/Waiting/.test(t.replace(/Freshness.*?Waiting/, "")), t);
  const quick = await p.$$eval("[data-region=facts] a", (l) => l.filter((a) => a.textContent === "raw").length);
  check("both proof links are there", quick === 2, quick);
  const plain = await text(p, "[data-checked]");
  check("the receipt says it in plain words", /61 seconds apart/.test(plain) && !/oracle|reporter|escrow/i.test(plain), plain);
  check("and folds the full check away", await p.$eval("[data-region=oracle] details", (d) => !d.open).catch(() => false));
  await shot(p, "deal-14");
  await ctx.close();
}

async function board() {
  const ctx = await browser.createBrowserContext();
  const p = await open(ctx, "#/");
  await p.waitForSelector(".proofs a[href^='#/pay/']", { timeout: 60_000 }).catch(() => {});
  check("the board links the last deposit that came back", !!(await p.$(".proofs a[href^='#/pay/']")));
  await shot(p, "board");
  await p.setViewport({ width: 390, height: 844 });
  await shot(p, "board-phone");
  await p.goto(`${BASE}/#/pay`);
  await p.waitForSelector("[name=train], .pay > .result", { timeout: 60_000 });
  await shot(p, "pay-phone");
  await ctx.close();
}

const runs = await Promise.allSettled([deposit(), twoTabs(), noAnswer(), board()]);
for (const r of runs) if (r.status === "rejected") check("ran to the end", false, String(r.reason));
await browser.close();
console.log(bad.length ? `${bad.length} failed` : "all passed");
process.exit(bad.length ? 1 : 0);
