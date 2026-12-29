/** One market: the stake panel, the oracle's reads and decision, and links to every transaction. */
import { CONTRACTS, REPORTERS } from "../config";
import { dayLabel, delay, hhmm, hhmmss, parseUsdc, payout, priceExact, shortId, usd, usdcExact } from "../lib/format";
import { closedEarly, didNotRun, overCap, toRow, type MarketRecord, type OracleRecord, type PoolLimit, type Row, type Side } from "../lib/model";
import { oraclePanel, type OracleConfig } from "../lib/oracle";
import * as wallet from "../wallet";
import { act } from "./accountbar";
import { setupProgress } from "./setup";
import { refresh, watch, type State } from "../store";
import type { RefusedPair } from "../lib/receipts";
import type { TxIndex } from "../chain/events";
import { html, patch, type Html } from "./dom";
import { accountLink, contractLink, NOTICE, ATTRIBUTION, replayBar, trainNames, txLink, type View } from "./parts";

/** A new passkey account holds 0.50 testnet USDC, so the default must fit that and the pool's cap on a long price. */
const form = { side: "late" as Side, amount: "0.10" };

export function plates(r: Row, m: MarketRecord): Html {
  const settled = m.outcome !== undefined && r.state !== "open" && r.state !== "closed";
  const second = !settled
    ? { label: "Late from", value: hhmm(r.lateFrom) }
    : r.state === "void"
      ? { label: "Outcome", value: didNotRun(m) ? "Did not run" : "No result" }
      : r.dueKnown
        ? { label: "Arrived", value: hhmm(r.dueAt + Number(m.outcome)) }
        : { label: Number(m.outcome) < 0 ? "Early by" : "Late by", value: delay(Math.abs(Number(m.outcome))).replace(/ (late|early)$/, "") };
  return html`<div class="plates">
    <div><small>${r.dueKnown ? "Due" : "Closes"}</small><b>${hhmm(r.dueAt)}</b></div>
    <div><small>${second.label}</small><b>${second.value}</b></div>
    <div><small>${r.state === "open" ? "Stakes close" : "Staked"}</small><b>${r.state === "open" ? hhmm(r.closesAt) : usd(m.staked)}</b></div>
  </div>`;
}

function setupButton(acct: wallet.Wallet | undefined): Html {
  if (acct?.status === "working") return setupProgress(acct, "stake__go");
  if (acct) return html`<button class="btn btn--primary stake__go" type="button" data-act="finish">${wallet.setupLabel(acct)}</button>`;
  if (wallet.passkeysOffered()) {
    return html`<div class="stake__go stake__signin"><button class="btn btn--primary" type="button" data-act="signin">Sign in with a passkey</button><button class="btn" type="button" data-act="test">Use a test account</button></div>`;
  }
  return html`<button class="btn btn--primary stake__go" type="button" data-act="test">Use a test account</button>`;
}

function signerNote(acct: wallet.Wallet | undefined): string {
  if (acct?.status === "ready") {
    return acct.kind === "passkey"
      ? `Signed with your passkey for account ${shortId(acct.address)}. Late Train pays the network fee; the pool takes the other side.`
      : `Signed by your test account ${shortId(acct.address)}. The pool takes the other side.`;
  }
  if (acct) return acct.note ?? "The account needs test money.";
  return wallet.passkeysOffered()
    ? "Use Face ID, a fingerprint or your device PIN. You get $0.50 of test money, and there is nothing to install or pay."
    : "A test account kept in this browser, with $0.50 of test money. Nothing to install or pay.";
}

function stakeForm(r: Row, s: State): Html {
  const acct = wallet.get();
  const ready = acct?.status === "ready";
  return html`<form class="stake" data-stake novalidate>
    <fieldset class="choice">
      <legend class="visually-hidden">Side</legend>
      <input type="radio" name="side" id="side-late" value="late">
      <label for="side-late">Back late<b>${priceExact(r.priceLate)}</b></label>
      <input type="radio" name="side" id="side-ontime" value="ontime">
      <label for="side-ontime">Back on time<b>${priceExact(r.priceOn)}</b></label>
    </fieldset>
    <div class="field">
      <label for="amount">Stake, testnet USDC</label>
      <input id="amount" name="amount" inputmode="decimal" autocomplete="off" aria-describedby="pays">
      <small id="pays" data-pays aria-live="polite"></small>
    </div>
    ${ready ? html`<button class="btn btn--primary stake__go" type="submit" data-go></button>` : setupButton(acct)}
    ${acct?.status === "working" ? "" : html`<p class="stake__note" data-note>${signerNote(acct)}</p>`}
    <p class="stake__note" data-result role="status"></p>
    <input type="hidden" data-min value="${s.pool?.minStake ?? 0n}">
  </form>`;
}

/** Keeps the payout line and the button in step with the side and amount, without re-rendering the form. */
function syncForm(root: HTMLElement, r: Row, m: MarketRecord, pool: PoolLimit | undefined): void {
  const f = root.querySelector<HTMLFormElement>("[data-stake]");
  if (!f) return;
  const amount = f.querySelector<HTMLInputElement>("#amount")!;
  const pays = f.querySelector<HTMLElement>("[data-pays]")!;
  const go = f.querySelector<HTMLButtonElement>("[data-go]");
  const stake = parseUsdc(amount.value);
  const bps = form.side === "late" ? r.priceLate : r.priceOn;
  const min = BigInt(f.querySelector<HTMLInputElement>("[data-min]")!.value || "0");
  const sideWords = form.side === "late" ? "late" : "on time";
  const tooMuch = (x: bigint) => pool !== undefined && overCap(m, form.side, payout(x, bps), x, pool);
  const refused = stake !== null && stake >= min && tooMuch(stake);
  amount.setAttribute("aria-invalid", String(stake === null || stake < min || refused));
  if (stake === null) {
    pays.textContent = "Type an amount, for example 0.10.";
  } else if (stake < min) {
    pays.textContent = `The smallest stake is ${usd(min)}.`;
  } else if (refused) {
    pays.textContent = tooMuch(min)
      ? `The pool can't cover ${sideWords} on this train, even at ${usd(min)}. Try ${form.side === "late" ? "on time" : "late"}, or another train.`
      : `It would pay ${usd(payout(stake, bps))}, more than the pool can risk on one train. Try a smaller stake.`;
  } else {
    const when = form.side === "late" ? `at ${hhmm(r.lateFrom)} or later` : `before ${hhmm(r.lateFrom)}`;
    pays.textContent = `Pays out ${usd(payout(stake, bps))} if it arrives ${r.dueKnown ? when : sideWords}.`;
  }
  if (go) {
    go.textContent = `Back ${sideWords} with ${stake === null ? "$0.00" : usd(stake)}`;
    go.disabled = stake === null || stake < min || refused;
  }
}

function resultWords(r: Row, m: MarketRecord): string {
  if (r.state === "void") {
    const why = didNotRun(m) ? "The train did not run" : "The oracle never had two reads that agreed on this arrival";
    return m.staked > 0n ? `${why}, so every stake went back to who placed it.` : `${why}. No one had backed it, so there was nothing to refund.`;
  }
  const side = r.state === "late" ? "late" : "on time";
  return (r.result?.paid ?? 0n) > 0n ? `Everyone who backed ${side} was paid in the settlement transaction itself.` : `No one had backed ${side}, so nothing was paid out.`;
}

function resultBlock(r: Row, m: MarketRecord, s: State): Html {
  const settled = s.events.index.settled.get(r.id);
  return html`<div class="result result--${r.state}">
    <b>${r.result?.text ?? ""}</b>
    <p>${resultWords(r, m)} ${settled ? txLink(settled.hash, `Settlement tx ${shortId(settled.hash)}`) : ""}</p>
  </div>`;
}

function closedBlock(r: Row): Html {
  if (r.refusals > 0) {
    return html`<div class="result result--closed"><b>Held: reads refused</b><p>The oracle turned down a read that was stale or did not match the other reporter's. They keep reading. If the two never agree, every stake is refunded.</p></div>`;
  }
  const early = closedEarly(r) ? `They closed early, at ${hhmm(r.closesAt)}, because the live feed no longer matched the price: the train was forecast late, cancelled or already in. Stakes placed before that keep their price. ` : "";
  return html`<div class="result result--closed"><b>Stakes are closed</b><p>${early}The market settles once the oracle writes the arrival. ${r.expected.text === "Checking the feed" ? "The reporters are reading the feed now." : ""}</p></div>`;
}

export function positionsTable(m: MarketRecord, index: TxIndex, none = "No one has backed this train yet."): Html {
  if (m.positions.length === 0) return html`<p class="quiet">${none}</p>`;
  const txs = [...(index.backed.get(m.id) ?? [])];
  return html`<table class="data positions">
    <caption class="visually-hidden">Positions</caption>
    <thead><tr><th scope="col">Account</th><th scope="col">Side</th><th scope="col" class="num">Stake</th><th scope="col" class="num opt">Pays out</th><th scope="col">Tx</th></tr></thead>
    <tbody>${m.positions.map((p) => {
      const i = txs.findIndex((t) => t.who === p.who && t.stake === p.stake && t.side === p.side);
      const tx = i >= 0 ? txs.splice(i, 1)[0] : undefined;
      return html`<tr><td>${accountLink(p.who)}</td><td>${p.side === "late" ? "Late" : "On time"}</td><td class="num">${usd(p.stake)}</td><td class="num opt">${usd(p.payout)}</td><td>${tx ? txLink(tx.hash, shortId(tx.hash)) : ""}</td></tr>`;
    })}</tbody>
  </table>`;
}

function oracleTable(m: MarketRecord, s: State): Html {
  return oracleChecks(s.oracle.get(m.id), s.oracleCfg);
}

/** The oracle's two reads, their freshness and agreement, and its decision, for one event. */
export function oracleChecks(ev: OracleRecord | undefined, cfg: OracleConfig | undefined, ended?: { refused?: RefusedPair }): Html {
  if (!ev || !cfg) return html`<p class="quiet">Reading the oracle…</p>`;
  const now = Math.floor(Date.now() / 1000);
  const p = oraclePanel(ev, REPORTERS, cfg, now, ended);
  const tone = (state: string) => (["Agrees", "Fresh", "Final", "Counted"].includes(state) ? "ok" : ["Disagrees", "Stale", "Disputed", "Refused"].includes(state) ? "bad" : "");
  return html`<table class="data oracle">
    <caption>Oracle check <span class="quiet subject">${ev.subject}</span></caption>
    <thead><tr><th scope="col">Check</th><th scope="col">Reading</th><th scope="col">State</th></tr></thead>
    <tbody>
      ${p.lines.map((l, i) => html`<tr><td>Reporter ${"AB"[i] ?? i + 1} ${accountLink(l.reporter)}</td><td>${l.reading}</td><td class="${tone(l.state)}">${l.state}</td></tr>`)}
      <tr><td>Freshness</td><td>${p.freshness}</td><td class="${tone(p.freshState)}">${p.freshState}</td></tr>
      <tr><td>Agreement</td><td>${p.agreement.text}${p.refusedTx ? html`, ${txLink(p.refusedTx)}` : ""}</td><td class="${tone(p.agreement.state)}">${p.agreement.state}</td></tr>
      <tr><td>Refusals on chain</td><td>${p.refusals === 0 ? "None" : `${p.refusals} refused ${p.refusals === 1 ? "read" : "reads"} (stale, early, from the future or disagreeing)`}</td><td class="${p.refusals ? "bad" : ""}">${p.refusals}</td></tr>
      <tr><td>Decision</td><td>${p.decision.text}</td><td class="${tone(p.decision.state)}">${p.decision.state}</td></tr>
    </tbody>
  </table>`;
}

function lateWords(seconds: number): string {
  return seconds % 60 === 0 ? `${seconds / 60} minutes` : `${seconds} seconds`;
}

function chainPanel(m: MarketRecord, s: State): Html {
  const ix = s.events.index;
  const listed = ix.listed.get(m.id);
  const settled = ix.settled.get(m.id);
  const max = 50;
  return html`<dl class="facts">
    <div><dt>Staked</dt><dd>${usd(m.staked)}</dd></div>
    <div><dt>Positions</dt><dd>${m.positions.length} of ${max}</dd></div>
    <div><dt>Pays if late</dt><dd>${usd(m.paysIfLate)}</dd></div>
    <div><dt>Pays if on time</dt><dd>${usd(m.paysIfOn)}</dd></div>
    <div><dt>Price, late</dt><dd>${priceExact(m.priceLate)}</dd></div>
    <div><dt>Price, on time</dt><dd>${priceExact(m.priceOn)}</dd></div>
    <div><dt>Late means</dt><dd>${lateWords(m.lateAfter)} or more after the timetable</dd></div>
    <div><dt>Route record</dt><dd>${m.route}</dd></div>
    <div><dt>Market contract</dt><dd>${contractLink(CONTRACTS.market)}</dd></div>
    <div><dt>Oracle contract</dt><dd>${contractLink(CONTRACTS.oracle)}</dd></div>
    <div><dt>Listed</dt><dd>${listed ? txLink(listed, shortId(listed)) : html`<span class="quiet">Searching recent ledgers</span>`}</dd></div>
    <div><dt>Settled</dt><dd>${settled ? txLink(settled.hash, `${shortId(settled.hash)}, ${hhmmss(settled.at)}`) : m.status === "Open" ? "Not yet" : html`<span class="quiet">Searching recent ledgers</span>`}</dd></div>
  </dl>`;
}

export function mountMarket(main: HTMLElement, id: number, side?: Side): View {
  if (side) form.side = side;
  watch(id);
  main.innerHTML = html`
    <nav class="crumbs" aria-label="Breadcrumb"><a href="#/">Board</a> <span aria-hidden="true">/</span> <span aria-current="page">Market ${id}</span></nav>
    <div data-region="replay"></div>
    <div class="split">
      <section class="panel" aria-labelledby="market-title">
        <header class="panel__head" data-region="head"><h1 id="market-title" tabindex="-1">Market ${id}</h1></header>
        <div class="panel__body">
          <div data-region="plates"></div>
          <div data-region="stake"></div>
          <div data-region="pay"></div>
          <div data-region="oracle"></div>
        </div>
      </section>
      <aside class="panel" aria-labelledby="chain-title">
        <header class="panel__head"><h2 id="chain-title">On chain</h2><p>Stellar testnet</p></header>
        <div class="panel__body">
          <div data-region="chain"></div>
          <h3>Positions</h3>
          <div data-region="positions"></div>
        </div>
      </aside>
    </div>
    <div class="plain"><p>${ATTRIBUTION}</p><p><strong>${NOTICE}</strong></p></div>`.value;

  const region = (name: string) => main.querySelector<HTMLElement>(`[data-region=${name}]`)!;
  let row: Row | undefined;
  let latest: { m: MarketRecord; pool: PoolLimit | undefined } | undefined;
  const sync = () => row && latest && syncForm(main, row, latest.m, latest.pool);

  main.addEventListener("change", (e) => {
    const t = e.target as HTMLInputElement;
    if (t.name === "side") {
      form.side = t.value as Side;
      sync();
    }
  });
  main.addEventListener("input", (e) => {
    const t = e.target as HTMLInputElement;
    if (t.name === "amount") {
      form.amount = t.value;
      sync();
    }
  });
  main.addEventListener("click", (e) => {
    const name = (e.target as HTMLElement).closest<HTMLElement>("[data-act]")?.dataset.act;
    if (name) void act(name);
  });
  main.addEventListener("submit", async (e) => {
    e.preventDefault();
    const f = e.target as HTMLFormElement;
    const out = f.querySelector<HTMLElement>("[data-result]")!;
    const go = f.querySelector<HTMLButtonElement>("[data-go]");
    if (!go) return;
    const stake = parseUsdc(form.amount);
    if (stake === null || stake <= 0n) {
      f.querySelector<HTMLInputElement>("#amount")!.focus();
      return;
    }
    go.disabled = true;
    go.setAttribute("aria-busy", "true");
    try {
      const r = await wallet.back(id, form.side, stake, (text) => (out.textContent = text));
      out.innerHTML = html`Done. Backed: it pays out ${usd(r.payout)} (${usdcExact(r.payout)} USDC) if you are right. ${txLink(r.hash, `tx ${shortId(r.hash)}`)}`.value;
      await refresh();
    } catch (err) {
      out.textContent = wallet.explain(err);
    } finally {
      go.disabled = wallet.get()?.status !== "ready";
      go.removeAttribute("aria-busy");
    }
  });

  return {
    update(s) {
      const m = s.markets.get(id);
      if (!m) {
        patch(region("plates"), s.count !== undefined && id >= s.count ? html`<p class="quiet">There is no market ${id} on this contract.</p>` : html`<p class="quiet">Reading the market contract on testnet…</p>`);
        return;
      }
      const now = Math.floor(Date.now() / 1000);
      row = toRow(m, now, s.oracle.get(id));
      const names = trainNames(row.train);
      document.title = `${names.to}, ${hhmm(row.dueAt)}: Late Train`;
      patch(
        region("head"),
        html`<div><h1 id="market-title" tabindex="-1">${names.to}${names.from ? html`<br><span class="from-line">${row.train.check ? "Not a real train: a test of the contracts" : `from ${names.from}`}</span>` : ""}</h1></div><p>Market ${id}, ${dayLabel(row.dueAt)}${row.train.headcode ? `, ${row.train.headcode}` : ""}${row.train.operator ? ` ${row.train.operator}` : ""}</p>`,
      );
      patch(region("replay"), replayBar(row.train));
      patch(region("plates"), plates(row, m));
      const stakeMarkup = row.result ? resultBlock(row, m, s) : row.state === "closed" ? closedBlock(row) : stakeForm(row, s);
      const before = region("stake").dataset.html;
      patch(region("stake"), stakeMarkup);
      if (before !== stakeMarkup.value && !row.result && row.state === "open") {
        const f = region("stake");
        f.querySelector<HTMLInputElement>(`#side-${form.side}`)!.checked = true;
        f.querySelector<HTMLInputElement>("#amount")!.value = form.amount;
      }
      latest = { m, pool: s.pool };
      sync();
      patch(
        region("pay"),
        row.state === "open" && !row.train.check && !row.train.replay
          ? html`<p class="pay-link"><a href="#/pay?market=${id}">Pay for something booked off this train</a>: a driver, a table, a guide. Paid if it gets in on time, refunded to you if it is late.</p>`
          : html``,
      );
      patch(region("oracle"), oracleTable(m, s));
      patch(region("chain"), chainPanel(m, s));
      patch(region("positions"), positionsTable(m, s.events.index));
    },
    destroy() {
      watch(undefined);
    },
  };
}
