/** The pool: what it holds, what it holds back, its shares, deposits and withdrawals, and its result per market. */
import { CONTRACTS } from "../config";
import { dayLabel, hhmm, parseUsdc, shortId, usd, usdcExact } from "../lib/format";
import { readShares } from "../chain/reads";
import { cachedRecord, loadRecord, type RecordData } from "../chain/record";
import * as wallet from "../wallet";
import { act } from "./accountbar";
import { refresh, state, type State } from "../store";
import { html, patch, type Html } from "./dom";
import { accountLink, contractLink, NOTICE, ATTRIBUTION, syncLine, txLink, type View } from "./parts";

const BPS = 10_000n;

function figures(s: State, mine: bigint | undefined): Html {
  const p = s.pool;
  if (!p) return html`<div class="plates plates--wide" aria-busy="true"><div><small>Pool value</small><b>…</b></div></div>`;
  const perShare = p.totalShares > 0n ? (p.value * 10_000_000n) / p.totalShares : 0n;
  return html`<div class="plates plates--wide">
    <div><small>Pool value</small><b>${usd(p.value)}</b></div>
    <div><small>Held for open markets</small><b>${usd(p.reserved)}</b></div>
    <div><small>Cap per market</small><b>${usd((p.value * p.capBps) / BPS)}</b></div>
    <div><small>Value per share</small><b>${usd(perShare)}</b></div>
    <div><small>Your shares</small><b>${mine === undefined || mine === 0n ? "None" : usdcExact(mine)}</b></div>
  </div>`;
}

/** Rows shown in the results table: the latest markets someone backed. The total covers every settled market. */
const RESULT_ROWS = 20;

const OUTCOME = { late: "Late", ontime: "On time", void: "Cancelled", expired: "No result" };

function results(d: RecordData | undefined): Html {
  if (!d) return html`<p class="quiet">Reading the settled markets on testnet…</p>`;
  const { settled, backed, result, rows } = d.summary.pool;
  if (settled === 0) return html`<p class="quiet">No market has settled yet.</p>`;
  const latest = rows.slice(0, RESULT_ROWS);
  if (latest.length === 0) return html`<p class="quiet">${settled} markets have settled. No one has backed one yet, so the pool has neither made nor paid anything.</p>`;
  return html`<table class="data results">
    <caption class="visually-hidden">The pool's result on each market someone backed</caption>
    <thead><tr><th scope="col" class="opt">Due</th><th scope="col">Train</th><th scope="col">Outcome</th><th scope="col" class="num opt">Staked</th><th scope="col" class="num opt">Paid</th><th scope="col" class="num">Pool result</th></tr></thead>
    <tbody>${latest.map((r) => {
      return html`<tr>
        <td class="opt">${hhmm(r.dueAt)}</td>
        <td><a href="#/market/${r.id}">${r.to}</a>${r.from ? html` <span class="quiet">from ${r.from},</span>` : ""} <span class="quiet">${dayLabel(r.dueAt).slice(4)}</span></td>
        <td class="out">${OUTCOME[r.state]} ${txLink(r.settleTx?.hash, "tx")}</td>
        <td class="num opt">${usd(r.staked)}</td>
        <td class="num opt">${usd(r.paid)}</td>
        <td class="num">${usd(r.staked - r.paid, { sign: true })}</td>
      </tr>`;
    })}</tbody>
    <tfoot><tr><td class="opt"></td><th scope="row" colspan="2">${backed} backed of ${settled} ended${latest.length < backed ? html`, latest ${latest.length} shown` : ""}</th><td class="opt"></td><td class="opt"></td><td class="num">${usd(result, { sign: true })}</td></tr></tfoot>
  </table>`;
}

function history(s: State): Html {
  const list = [...s.events.index.liquidity].sort((a, b) => b.at - a.at);
  if (list.length === 0 && !s.eventsRead) return html`<p class="quiet">Reading recent ledgers…</p>`;
  if (list.length === 0) return html`<p class="quiet">No deposits or withdrawals in the last week of ledgers.</p>`;
  return html`<table class="data">
    <caption class="visually-hidden">Deposits and withdrawals</caption>
    <thead><tr><th scope="col">Provider</th><th scope="col" class="num">Amount</th><th scope="col">Tx</th></tr></thead>
    <tbody>${list.map(
      (l) => html`<tr><td>${accountLink(l.who)}</td><td class="num">${l.amount < 0n ? `Out ${usd(-l.amount)}` : `In ${usd(l.amount)}`}</td><td>${txLink(l.hash, shortId(l.hash))}</td></tr>`,
    )}</tbody>
  </table>`;
}

function lpForm(): Html {
  const a = wallet.get();
  const ready = !!a && a.status !== "working" && a.status !== "error";
  if (!a) {
    return wallet.passkeysOffered()
      ? html`<div class="lp lp--none">
      <div class="stake__signin"><button class="btn btn--primary" type="button" data-act="signin">Sign in with a passkey</button><button class="btn" type="button" data-act="test">Use a test account</button></div>
      <p class="stake__note">Use Face ID, a fingerprint or your device PIN. You get $0.50 of test money, and there is nothing to install or pay.</p>
    </div>`
      : html`<div class="lp lp--none">
      <button class="btn btn--primary" type="button" data-act="test">Use a test account</button>
      <p class="stake__note">A test account kept in this browser, with $0.50 of test money. Nothing to install or pay.</p>
    </div>`;
  }
  return html`<form class="lp" data-lp novalidate>
    <div class="field">
      <label for="lp-amount">Amount, testnet USDC</label>
      <input id="lp-amount" name="lp-amount" inputmode="decimal" autocomplete="off" value="0.10">
    </div>
    <button class="btn" type="submit" name="act" value="deposit" ${ready ? "" : "disabled"}>Deposit</button>
    <button class="btn" type="submit" name="act" value="withdraw" ${ready ? "" : "disabled"}>Withdraw</button>
    <p class="stake__note" data-lp-note role="status">${ready ? "Withdrawals pay out at the pool's value; money open markets could owe stays in. Deposits are priced as if the pool wins every open market, so nobody can buy into a result that is already known." : "Setting up your account…"}</p>
  </form>`;
}

export function mountPool(main: HTMLElement): View {
  main.innerHTML = html`
    <div class="head">
      <div>
        <h1 tabindex="-1">The pool</h1>
        <p>The counterparty to every market. Anyone can fund it, and shares its profit or loss.</p>
      </div>
      <p class="sync" data-region="sync" aria-live="polite"></p>
    </div>
    <div data-region="figures"></div>
    <div class="split">
      <section class="panel" aria-labelledby="results-title">
        <header class="panel__head"><h2 id="results-title">Result per backed market</h2><p>Stakes in, less payouts</p></header>
        <div class="panel__body" data-region="results"></div>
      </section>
      <aside class="panel" aria-labelledby="lp-title">
        <header class="panel__head"><h2 id="lp-title">Provide liquidity</h2><p>${contractLink(CONTRACTS.market)}</p></header>
        <div class="panel__body">
          <div data-region="lp"></div>
          <h3>Deposits and withdrawals</h3>
          <div data-region="history"></div>
        </div>
      </aside>
    </div>
    <div class="plain"><p>${ATTRIBUTION}</p><p><strong>${NOTICE}</strong></p></div>`.value;

  const region = (name: string) => main.querySelector<HTMLElement>(`[data-region=${name}]`)!;
  let mine: bigint | undefined;
  let last: State | undefined;
  state.events.wantLiquidity();
  // The settled markets come from the record, read at most once a minute.
  const showResults = () => patch(region("results"), results(cachedRecord()));
  const readResults = () => void loadRecord().then(showResults, () => undefined);

  async function loadShares() {
    const a = wallet.get();
    mine = a?.address ? await readShares(a.address).catch(() => undefined) : undefined;
    if (last) patch(region("figures"), figures(last, mine));
  }
  void loadShares();
  let shownFor = wallet.get()?.address;
  const off = wallet.subscribe(() => {
    const now = wallet.get()?.address;
    if (now !== shownFor) {
      shownFor = now;
      void loadShares();
    }
  });

  main.addEventListener("click", (e) => {
    const name = (e.target as HTMLElement).closest<HTMLElement>("[data-act]")?.dataset.act;
    if (name) void act(name);
  });
  main.addEventListener("submit", async (e) => {
    e.preventDefault();
    const f = e.target as HTMLFormElement;
    const act = ((e as SubmitEvent).submitter as HTMLButtonElement | null)?.value;
    const note = f.querySelector<HTMLElement>("[data-lp-note]")!;
    const amount = parseUsdc(f.querySelector<HTMLInputElement>("#lp-amount")!.value);
    if (amount === null || amount <= 0n) {
      note.textContent = "Type an amount, for example 0.10.";
      return;
    }
    const buttons = f.querySelectorAll("button");
    buttons.forEach((b) => (b.disabled = true));
    const onStep = (text: string) => (note.textContent = text);
    try {
      if (act === "withdraw") {
        const p = last?.pool;
        if (!p || p.value <= 0n) throw new Error("The pool's value is not known yet.");
        let shares = (amount * p.totalShares) / p.value;
        if (mine !== undefined && shares > mine) shares = mine;
        const r = await wallet.withdraw(shares, onStep);
        note.innerHTML = html`Done. Withdrew ${usd(r.amount)} for ${usdcExact(shares)} shares. ${txLink(r.hash)}`.value;
      } else {
        const r = await wallet.deposit(amount, onStep);
        note.innerHTML = html`Done. Deposited ${usd(amount)} for ${usdcExact(r.shares)} shares. ${txLink(r.hash)}`.value;
      }
      await loadShares();
      await refresh();
    } catch (err) {
      note.textContent = wallet.explain(err);
    } finally {
      buttons.forEach((b) => (b.disabled = false));
    }
  });

  return {
    update(s) {
      last = s;
      patch(region("sync"), syncLine(s));
      patch(region("figures"), figures(s, mine));
      showResults();
      readResults();
      patch(region("lp"), lpForm());
      patch(region("history"), history(s));
    },
    destroy() {
      off();
    },
  };
}
