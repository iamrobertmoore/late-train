/**
 * The record (#/record): every train the oracle settled on testnet. Settled markets come from a daily count of
 * the contracts and the browser reads the rest. "Recount them all" ignores that count and reads every market here,
 * so nobody has to trust the file.
 */
import { CONTRACTS } from "../config";
import { loadRecord, MARKET_CONTRACTS, recount, type RecordData } from "../chain/record";
import { count, dayLabel, hhmm, hhmmss, shortId, usd } from "../lib/format";
import { dealStory, decidedTrains, lastDeal, minSec, recordStrip, type RecordRow, type RecordSummary } from "../lib/record";
import { html, patch, type Html } from "./dom";
import { ATTRIBUTION, contractLink, NOTICE, txLink, type View } from "./parts";

const REFRESH_MS = 60_000;

function plates(s: RecordSummary | undefined): Html {
  const v = (f: (s: RecordSummary) => string | number) => (s ? f(s) : "…");
  return html`<div class="plates plates--wide"${s ? "" : html` aria-busy="true"`}>
      <div><small>Trains settled</small><b>${v((s) => count(decidedTrains(s)))}</b></div>
      <div><small>Late, 5 min or more</small><b>${v((s) => s.late.toLocaleString("en-GB"))}</b></div>
      <div><small>On time</small><b>${v((s) => s.onTime.toLocaleString("en-GB"))}</b></div>
      <div><small>No result: cancelled or reads disagreed</small><b>${v((s) => s.void + s.expired)}</b></div>
      <div><small>Deposits paid out / sent back</small><b>${v((s) => `${s.deals.paid} / ${s.deals.refunded}`)}</b></div>
    </div>
    <div class="plates plates--wide plates--second">
      <div><small>Trains with a stake</small><b>${v((s) => s.stakedTrains)}</b></div>
      <div><small>Staked / paid out</small><b>${v((s) => `${usd(s.staked)} / ${usd(s.paid)}`)}</b></div>
      <div><small>Reporter reads on chain</small><b>${v((s) => count(s.oracle.reads))}</b></div>
      <div><small>Trains it refused reads on</small><b>${v((s) => s.oracle.eventsWithRefusals)}</b></div>
      <div><small>Both reads the same second</small><b>${v((s) => count(s.oracle.identical))}</b></div>
    </div>`;
}

function outcomeCell(r: RecordRow): Html {
  if (r.state === "void") return html`<td class="rec__out exp--muted">Did not run</td>`;
  if (r.state === "expired") return html`<td class="rec__out exp--muted">No outcome</td>`;
  return html`<td class="rec__out${r.state === "late" ? " exp--late" : ""}">${minSec(r.outcome ?? 0)}</td>`;
}

function resultText(r: RecordRow): string {
  const word = { late: "Late", ontime: "On time", void: "Refunded", expired: "Expired, refunded" }[r.state];
  if (r.paid > 0n && (r.state === "late" || r.state === "ontime")) return `${word}, paid ${usd(r.paid)}`;
  return word;
}

function rowMarkup(r: RecordRow): Html {
  const to = r.contract === "v2" ? html`<a href="#/market/${r.id}">${r.to}</a>` : html`${r.to}`;
  const settle = r.settleTx ? txLink(r.settleTx.hash, `tx ${shortId(r.settleTx.hash)}`) : contractLink(MARKET_CONTRACTS[r.contract]);
  return html`<tr class="row">
    <td class="due">${hhmm(r.dueAt)}</td>
    <td class="to">${to}${r.from ? html`<span class="to__sub"><span class="to__from">${r.from}</span></span>` : ""}</td>
    <td class="from">${r.from}</td>
    ${outcomeCell(r)}
    <td class="rec__result">${resultText(r)}</td>
    <td class="rec__tx">${settle} <span class="tag">${r.contract}</span></td>
  </tr>`;
}

/** Rows shown before "Show all". */
const FIRST_ROWS = 20;

function trains(s: RecordSummary | undefined, error: string | undefined, all: boolean, d?: RecordData): Html {
  if (!s) {
    return html`<tr class="row row--note"><td colspan="6">${error ? html`<b>Testnet did not answer.</b> ${error}` : html`<b>Reading the contracts on testnet.</b> Market v2, market v1, the oracle and the escrow.`}</td></tr>`;
  }
  if (s.rows.length === 0) return html`<tr class="row row--note"><td colspan="6"><b>No train has settled yet.</b></td></tr>`;
  const shown = all ? s.rows : s.rows.slice(0, FIRST_ROWS);
  const every = d?.csv && d.countedTrains !== undefined && d.countedTo !== undefined ? html` <a href="${d.csv}" download="late-train-record.csv">All ${count(d.countedTrains)} that ended by ${hhmm(d.countedTo)} on ${dayLabel(d.countedTo)}, refunds included, as a CSV</a>` : "";
  const more =
    shown.length < s.rows.length
      ? html`<tr class="row row--note"><td colspan="6"><button class="btn btn--small btn--board" type="button" data-act="all">Show ${s.rows.length < s.trains ? `the latest ${s.rows.length}` : `all ${s.rows.length} trains`}</button> Latest ${shown.length} shown.${every}</td></tr>`
      : shown.length < s.trains
        ? html`<tr class="row row--note"><td colspan="6">Latest ${shown.length} shown.${every}</td></tr>`
        : "";
  // A heading wherever the day changes: a time alone would not say which day.
  const day = (r: RecordRow | undefined) => (r ? dayLabel(r.dueAt) : "");
  return html`${shown.map((r, i) => html`${day(r) !== day(shown[i - 1]) ? html`<tr class="row row--group"><th scope="rowgroup" colspan="6">${day(r)}</th></tr>` : ""}${rowMarkup(r)}`)}${more}`;
}

/** What the big number is and is not: nearly all of these trains had nothing riding on them. */
function plainly(d: RecordData | undefined): Html {
  if (!d) return html``;
  const s = d.summary;
  const f = d.feeds;
  return html`<p class="record-strip">The keeper lists trains whether or not anyone backs them, so most had no money on them: ${count(s.stakedTrains)} had a stake, all testnet USDC.${f && f.trust + f.relay > 0 ? html` By the keeper's own log, which I add by hand, of those${d.feedsTo === undefined ? " it covers" : ` due by ${hhmm(d.feedsTo)} on ${dayLabel(d.feedsTo)}`}, ${count(f.trust)} were decided by two separate rail systems, Darwin and TRUST, and ${count(f.relay)} by Darwin read twice over two servers. TRUST joined on 22 December, and Darwin still stands in when TRUST has no arrival.` : ""}</p>`;
}

/** Where the numbers come from, and the button that proves them. */
function source(d: RecordData | undefined, counting: boolean): Html {
  if (!d) return html``;
  if (d.countedTo === undefined && !counting) return html`<p class="record-strip">Recounted: ${count(d.summary.trains)} trains, refunded ones included, read one by one from the contracts by your browser.</p>`;
  return html`<p class="record-strip">Settled markets never change, so the ones up to ${hhmm(d.countedTo ?? d.readAt)} on ${dayLabel(d.countedTo ?? d.readAt)} come from a daily count of the contracts. Your browser reads the rest now. <button class="btn btn--small" type="button" data-act="recount" ${counting ? html`disabled aria-busy="true"` : ""}>${counting ? "Recounting…" : "Recount them all"}</button></p>`;
}

function checks(d: RecordData | undefined): Html {
  const s = d?.summary;
  const gap = s?.oracle.maxGap;
  return html`<dl class="facts">
    <div><dt>Market v2</dt><dd>${contractLink(CONTRACTS.market)}</dd></div>
    <div><dt>Market v1, 21 Dec</dt><dd>${contractLink(CONTRACTS.marketV1)}</dd></div>
    <div><dt>Oracle</dt><dd>${contractLink(CONTRACTS.oracle)}</dd></div>
    <div><dt>Pay on arrival escrow</dt><dd>${contractLink(CONTRACTS.escrow)}</dd></div>
    <div><dt>Ended on v2, on v1, refunds included</dt><dd>${s ? `${s.byContract.v2}, ${s.byContract.v1}` : "…"}</dd></div>
    <div><dt>Reads 1 to ${s?.oracle.tolerance ?? 60} s apart</dt><dd>${s ? s.oracle.withinTolerance : "…"}</dd></div>
    <div><dt>Largest gap between two reads</dt><dd>${gap === null || gap === undefined ? "…" : `${gap} s`}</dd></div>
    <div><dt>Not settled: open now, or left on v1</dt><dd>${s ? s.open : "…"}</dd></div>
  </dl>`;
}

/** Deals shown before "Show all". */
const FIRST_DEALS = 6;

function deals(s: RecordSummary | undefined, all: boolean): Html {
  if (!s) return html`<p class="quiet">Reading the escrow…</p>`;
  if (s.deals.rows.length === 0) return html`<p class="quiet">No deposit has been left yet.</p>`;
  const word = { paid: "Paid to the venue", refunded: "Deposit sent back", waiting: "Waiting for the train" };
  return html`<table class="data">
    <caption class="visually-hidden">Pay on arrival deposits</caption>
    <thead><tr><th scope="col">Deposit</th><th scope="col">What happened</th><th scope="col" class="num">Amount</th></tr></thead>
    <tbody>${s.deals.rows.slice(0, all ? undefined : FIRST_DEALS).map((d) => html`<tr><td><a href="#/pay/${d.id}">Deposit ${d.id}</a></td><td>${word[d.state]}${d.to !== undefined && d.value !== undefined ? html`<br><small class="quiet">${dealStory({ to: d.to, value: d.value, ...(d.limit === undefined ? {} : { limit: d.limit }) })}</small>` : ""}</td><td class="num">${usd(d.amount)}</td></tr>`)}</tbody>
  </table>${all || s.deals.rows.length <= FIRST_DEALS ? "" : html`<p><button class="btn btn--small" type="button" data-act="all-deals">Show all ${s.deals.rows.length} deposits</button></p>`}${s.deals.practice ? html`<p class="quiet">Not counted: ${s.deals.practice} practice ${s.deals.practice === 1 ? "deposit" : "deposits"} left on trains that were already in.</p>` : ""}`;
}

function syncText(d: RecordData | undefined, error: string | undefined, counting: boolean): Html {
  if (error && !d) return html`<span class="sync__err">Testnet did not answer. Trying again every minute.</span>`;
  if (!d) return html`Reading the contracts on testnet…`;
  if (counting) return html`Reading every market from the contracts…`;
  if (error) return html`<span class="sync__err">Last read ${hhmmss(d.readAt)}. Testnet did not answer since; trying again.</span>`;
  if (d.countedTo === undefined) return html`Every market read from the contracts, just now, by your browser.`;
  return html`Read from testnet at ${hhmmss(d.readAt)}. Updates every minute.`;
}

export function mountRecord(main: HTMLElement): View {
  main.innerHTML = html`
    <div class="head">
      <div>
        <h1 tabindex="-1">The record</h1>
        <p>Every train the oracle settled on testnet, counted from the contracts. <a href="#/fool">Try to fool the oracle</a>, or see <a href="#/pool">the pool</a> that takes the other side of each stake.</p>
      </div>
      <p class="sync" data-region="sync" aria-live="polite"></p>
    </div>
    <div data-region="plates"></div>
    <div data-region="source"></div>
    <div class="split split--even">
      <section class="panel" aria-labelledby="check-title">
        <header class="panel__head"><h2 id="check-title">Check it yourself</h2><p>Each link opens stellar.expert</p></header>
        <div class="panel__body" data-region="checks"></div>
      </section>
      <section class="panel" aria-labelledby="deals-title">
        <header class="panel__head"><h2 id="deals-title">Pay on arrival</h2><p><a href="#/pay">Leave a deposit</a>, or <a href="#/deposits">see yours</a></p></header>
        <div class="panel__body" data-region="deals"></div>
      </section>
    </div>
    <section class="board board--record" aria-labelledby="trains-title">
      <h2 class="visually-hidden" id="trains-title">Every settled train</h2>
      <table>
        <thead><tr><th scope="col">Due</th><th scope="col">Arriving at</th><th scope="col" class="from">From</th><th scope="col">Arrived</th><th scope="col">Result</th><th scope="col" class="rec__tx">Settled by</th></tr></thead>
        <tbody data-region="trains"></tbody>
      </table>
    </section>
    <div class="plain"><p>${ATTRIBUTION}</p><p><strong>${NOTICE}</strong></p></div>`.value;

  const region = (name: string) => main.querySelector<HTMLElement>(`[data-region=${name}]`)!;
  let data: RecordData | undefined;
  let error: string | undefined;
  let alive = true;
  let all = false;
  let allDeals = false;
  let counting = false;
  main.addEventListener("click", (e) => {
    if ((e.target as HTMLElement).closest("[data-act=recount]") && !counting) {
      counting = true;
      render();
      void recount()
        .then((d) => ((data = d), (error = undefined)), (err: unknown) => (error = err instanceof Error ? err.message : String(err)))
        .finally(() => {
          counting = false;
          if (alive) render();
        });
    }
    if ((e.target as HTMLElement).closest("[data-act=all-deals]")) {
      allDeals = true;
      render();
    }
    if ((e.target as HTMLElement).closest("[data-act=all]")) {
      all = true;
      render();
    }
  });

  function render() {
    const s = data?.summary;
    patch(region("sync"), syncText(data, error, counting));
    patch(region("plates"), plates(s));
    patch(region("source"), html`${plainly(data)}${source(data, counting)}`);
    patch(region("trains"), trains(s, error, all, data));
    patch(region("checks"), checks(data));
    patch(region("deals"), deals(s, allDeals));
  }

  async function refresh(maxAge = REFRESH_MS) {
    try {
      data = await loadRecord(maxAge);
      error = undefined;
    } catch (err) {
      error = err instanceof Error ? err.message : String(err);
    }
    if (alive) render();
  }

  render();
  void refresh();
  const timer = setInterval(() => {
    if (document.visibilityState === "visible") void refresh();
  }, REFRESH_MS);
  document.title = "The record: Late Train";

  return {
    update() {},
    destroy() {
      alive = false;
      clearInterval(timer);
    },
  };
}

/** The line on the board, once the record has been read. */
export function recordLine(d: RecordData | undefined): Html {
  if (!d) return html``;
  const back = lastDeal(d.summary, "refunded");
  return html`<ul class="proofs">
      ${back ? html`<li><a href="#/pay/${back.id}"><b>See the last one sent back</b><span>${usd(back.amount)} back. ${dealStory(back)}</span></a></li>` : ""}
      <li><a href="#/pay"><b>Settle one in 30 seconds</b><span>Leave a test deposit on a train that is already in</span></a></li>
      <li><a href="#/record"><b>See the record</b><span>${recordStrip(d.summary)}</span></a></li>
      <li><a href="#/fool"><b>Try to fool the oracle</b><span>Send it two false reads and see what it says</span></a></li>
    </ul>`;
}

/** For someone whose own train is hours off: finished deposits to look at, one each way. */
export function finishedDeals(d: RecordData | undefined, not: number): Html {
  if (!d) return html``;
  const back = lastDeal(d.summary, "refunded");
  const paid = lastDeal(d.summary, "paid");
  const links = [back && html`<a href="#/pay/${back.id}">One that came back</a> (${dealStory(back)})`, paid && html`<a href="#/pay/${paid.id}">one that was paid</a> (${dealStory(paid)})`].filter((x) => x !== undefined);
  if (links.length < 2 || back?.id === not || paid?.id === not) return html``;
  return html`<p class="record-strip">${not < 0 ? "Look at a finished one meanwhile." : "No need to wait for this one."} ${links[0]!}, ${links[1]!}, or <a href="#/fool">try to fool the oracle</a>.</p>`;
}

