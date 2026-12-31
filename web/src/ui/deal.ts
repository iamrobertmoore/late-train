/**
 * One arrival escrow deal (#/pay/:id): what it holds and for whom, the oracle's reads for its train,
 * and a Release button anyone can press once the outcome is final.
 */
import { CONTRACTS, POLL_MS, REPORTERS, escrowOf, expert, horizonTx, PRACTICE_VENUE } from "../config";
import { RelayUnavailable, dealTxs, noteTx, readDeal, releaseViaRelay, type DealTxs } from "../chain/escrow";
import { findMarket } from "../chain/find";
import { readOracleConfig, readOracleEvents } from "../chain/reads";
import { dealStatus, dealWarnings, isOurs, isPractice, span, type DealRecord } from "../lib/escrow";
import { dayLabel, hhmm, hhmmss, shortId, usd } from "../lib/format";
import { toRow, type MarketRecord, type OracleRecord, type Row } from "../lib/model";
import { arrivalWords, type OracleConfig } from "../lib/oracle";
import { shortfalls, wanted, type DepositRequest } from "../lib/request";
import { nameBooking } from "./bookings";
import * as wallet from "../wallet";
import type { State } from "../store";
import { html, patch, type Html } from "./dom";
import { oracleChecks } from "./market";
import { finishedDeals } from "./record";
import { cachedRecord, loadRecord } from "../chain/record";
import { ATTRIBUTION, NOTICE, contractLink, trainNames, txLink, type View } from "./parts";
import { StrKey } from "@stellar/stellar-sdk";
import { loadReceipts } from "../chain/receipts";
import type { RefusedPair } from "../lib/receipts";

function who(address: string): Html {
  const href = StrKey.isValidContract(address) ? expert.contract(address) : expert.account(address);
  return html`<a class="tx" href="${href}" target="_blank" rel="noopener">${address === PRACTICE_VENUE ? "Practice venue" : shortId(address)}</a>`;
}

function minutesWords(seconds: number): string {
  if (seconds <= 0) return "No later than the timetable";
  return seconds % 60 === 0 ? `Within ${seconds / 60} min` : `Within ${seconds} s`;
}

/** The transaction on the explorer, and again on Stellar's own API for when the explorer has not caught up. */
function proof(hash: string): Html {
  return html`${txLink(hash, shortId(hash))} <a class="tx quiet" href="${horizonTx(hash)}" target="_blank" rel="noopener">raw</a>`;
}

interface Local {
  /** The last pair of reads the oracle turned down for this train, if one was written down. */
  refused?: RefusedPair;
  /** The week's ledgers have been searched. */
  searched?: boolean;
  deal?: DealRecord | null;
  event?: OracleRecord;
  /** The market that names this deal's train, once the board no longer holds it. Null when there is none. */
  market?: MarketRecord | null;
  cfg?: OracleConfig;
  txs: DealTxs;
  error?: string;
  releasing?: string;
  releaseError?: string;
}

/** Which booking the link says this is for, and whether the deposit is what was asked. The words are the link's, so it says so. */
function booking(req: DepositRequest | undefined, d: DealRecord, row: Row | undefined, lockedAt: number | undefined): Html {
  if (!req) return html``;
  const short = shortfalls(req, d, row?.dueKnown ? { toCrs: row.train.toCrs, dueAt: row.dueAt, lockedAt: lockedAt ?? row.closesAt } : undefined);
  if (short.length) return html`<div class="result result--warn" role="alert" data-booking="short"><b>Not what was asked for</b><p>The link says this is for ${req.what}.</p>${short.map((w) => html`<p>${w}</p>`)}</div>`;
  return html`<div class="result" data-booking="met"><b>${req.what}</b><p>That is what the link calls it. The deposit matches the request in the link: ${usd(req.amount)}, back if the train is more than ${req.minutes} min late${wanted(req) ? `, on a train ${wanted(req)}` : ""}.</p></div>`;
}

export function mountDeal(main: HTMLElement, id: number, req?: DepositRequest): View {
  main.innerHTML = html`
    <nav class="crumbs" aria-label="Breadcrumb"><a href="#/">Board</a> <span aria-hidden="true">/</span> <a href="#/pay">Pay on arrival</a> <span aria-hidden="true">/</span> <span aria-current="page">Deposit ${id}</span></nav>
    <div class="split">
      <section class="panel" aria-labelledby="deal-title">
        <header class="panel__head" data-region="head"><h1 id="deal-title" tabindex="-1">Deposit ${id}</h1></header>
        <div class="panel__body">
          <div data-region="plates"></div>
          <div data-region="booking"></div>
          <div data-region="status"></div>
          <div data-region="others"></div>
          <div data-region="oracle"></div>
        </div>
      </section>
      <aside class="panel" aria-labelledby="deal-chain">
        <header class="panel__head"><h2 id="deal-chain">On chain</h2><p>Stellar testnet</p></header>
        <div class="panel__body"><div data-region="facts"></div></div>
      </aside>
    </div>
    <div class="plain"><p>${ATTRIBUTION}</p><p><strong>${NOTICE}</strong></p></div>`.value;
  document.title = `Deposit ${id}: Late Train`;

  const region = (name: string) => main.querySelector<HTMLElement>(`[data-region=${name}]`)!;
  const local: Local = { txs: {} };
  let store: State | undefined;
  let alive = true;
  /** Whether the finished deals to show beside a waiting one have been asked for. */
  let others = false;
  let timer: ReturnType<typeof setTimeout> | undefined;

  const listed = (event: string) => (store ? [...store.markets.values()].find((x) => x.event === event) : undefined);

  const render = () => {
    if (!alive) return;
    const d = local.deal;
    if (d === undefined) {
      patch(region("plates"), local.error ? html`<p class="sync__err">${local.error}</p>` : html`<p class="quiet">Looking up this deposit…</p>`);
      return;
    }
    if (d === null) {
      patch(region("plates"), html`<div class="result"><b>No deposit ${id}</b><p>The escrow contract has none with that number. <a href="#/pay">Make one</a>.</p></div>`);
      return;
    }
    const now = Math.floor(Date.now() / 1000);
    const m = listed(d.event) ?? local.market ?? undefined;
    const row = m ? toRow(m, now, local.event) : undefined;
    const names = row ? trainNames(row.train) : undefined;
    const st = dealStatus(d, local.event, now, local.txs.release?.to);
    const practice = isPractice(d, local.event) && d.recipient === PRACTICE_VENUE;
    const lockedAt = local.txs.lock?.at || undefined;
    const settledAt = local.event?.status === "Final" ? local.event.decidedAt : undefined;
    const warnings = dealWarnings(d, CONTRACTS, row?.dueKnown ? row.dueAt : undefined, practice ? {} : { lockedAt, closedAt: m?.closesAt, decidedAt: settledAt });
    const usdc = d.token === CONTRACTS.usdc;
    const amount = usdc ? usd(d.amount) : `${d.amount} units`;

    patch(
      region("head"),
      html`<div><h1 id="deal-title" tabindex="-1">${names ? names.to : `Deposit ${id}`}${names?.from ? html`<br><span class="from-line">from ${names.from}</span>` : ""}</h1></div><p>Deposit ${id}</p>`,
    );
    if (names && row) document.title = `Deposit ${id}, ${hhmm(row.dueAt)} to ${names.to}: Late Train`;
    patch(
      region("plates"),
      html`<div class="plates">
        <div><small>Amount</small><b>${amount}</b></div>
        <div><small>${row?.dueKnown ? `Due${dayLabel(row.dueAt) === dayLabel(now) ? "" : ` ${dayLabel(row.dueAt)}`}` : "Train"}</small><b>${row ? hhmm(row.dueAt) : local.market === null ? "Not listed" : "…"}</b></div>
        <div><small>Late after</small><b>${d.maxDelay % 60 === 0 ? `${d.maxDelay / 60} min` : `${d.maxDelay} s`}</b></div>
      </div>`,
    );

    patch(region("booking"), booking(req, d, row, lockedAt));
    const busy = local.releasing !== undefined;
    const release = local.txs.release;
    const paidTo = release?.to || (st.payee === "recipient" ? d.recipient : st.payee === "sender" ? d.sender : undefined);
    patch(
      region("status"),
      html`${warnings.length ? html`<div class="result result--warn" role="alert" data-deal-warning><b>Do not rely on this deposit</b>${warnings.map((w) => html`<p>${w}</p>`)}</div>` : ""}${!isOurs(d, CONTRACTS) ? "" : html`<div class="result result--deal result--${st.state}" data-deal-state="${st.state}">
        <b>${st.title}</b>
        <p>${st.text}</p>
        ${practice ? html`<p class="stake__note" data-practice>This was a practice run. The train was already in when the deposit was left, so the answer was known. On a real booking, deposits close before the train is due.</p>` : ""}
        ${d.released || practice ? "" : html`<p class="stake__note">Send this page to whoever holds your booking, so they can check it. <button class="btn btn--small" type="button" data-copy>Copy the link</button></p>`}
        ${st.canRelease
          ? html`<p><button class="btn btn--primary" type="button" data-release ${busy ? html`disabled aria-busy="true"` : ""}>${st.payee === "recipient" ? `Release: pay ${shortId(d.recipient)}` : `Release: refund ${shortId(d.sender)}`}</button></p>`
          : ""}
        ${release && paidTo ? html`<p data-release-tx="${release.hash}" data-paid-to="${paidTo}">${paidTo === d.sender ? "Refunded" : "Paid"} ${who(paidTo)} ${usd(d.amount)} in ${txLink(release.hash, `tx ${shortId(release.hash)}`)}${release.at ? `, ${hhmmss(release.at)}` : ""}.</p>` : ""}
        ${st.canRelease || local.releasing || local.releaseError ? html`<p class="stake__note" role="status" data-release-note>${local.releasing ?? local.releaseError ?? "Anyone can press this. Who gets the money depends only on the train. Late Train pays the fee."}</p>` : ""}
      </div>`}`,
    );
    if (st.state === "waiting" && !others) {
      others = true;
      void loadRecord().then(render, () => undefined);
    }
    patch(region("others"), st.state === "waiting" ? finishedDeals(cachedRecord(), id) : html``);
    const ended = d.released ? { refused: local.refused } : undefined;
    const open = region("oracle").querySelector("details")?.open ?? false;
    patch(
      region("oracle"),
      local.event && local.cfg
        ? html`<h2 class="checked__title">How the arrival ${d.released ? "was" : "is"} checked</h2>
          <p class="checked" data-checked>${arrivalWords(local.event, REPORTERS, local.cfg, now, ended)}</p>
          <details class="how"><summary>Every check, with who made it</summary>${oracleChecks(local.event, local.cfg, ended)}</details>`
        : oracleChecks(local.event, local.cfg, ended),
    );
    const checks = region("oracle").querySelector("details");
    if (checks) checks.open = open;
    const missing = html`<span class="quiet">${local.searched ? "Older than the week testnet keeps" : "Searching recent ledgers"}</span>`;
    patch(
      region("facts"),
      html`<dl class="facts">
        <div><dt>Paying</dt><dd>${who(d.sender)}</dd></div>
        <div><dt>Paid to, if in time</dt><dd>${who(d.recipient)} <a class="quiet" href="#/deposits?to=${d.recipient}">its deposits</a></dd></div>
        <div><dt>Amount</dt><dd>${usdc ? html`${amount} testnet USDC` : html`${amount} of ${contractLink(d.token)}`}</dd></div>
        <div><dt>In time means</dt><dd>${d.maxDelay <= 0 ? "No later than the timetable" : `${minutesWords(d.maxDelay).replace("Within ", "")} or less after the timetable`}</dd></div>
        <div><dt>Late or cancelled</dt><dd>Refunds the payer</dd></div>
        ${d.refundAt === undefined ? "" : html`<div><dt>No result</dt><dd>Refunds the payer from ${hhmm(d.refundAt)}, ${dayLabel(d.refundAt)}</dd></div>`}
        ${row?.dueKnown ? html`<div><dt>Due</dt><dd>${hhmm(row.dueAt)}, ${dayLabel(row.dueAt)}</dd></div>` : ""}
        ${m ? html`<div><dt>This train on the board</dt><dd><a href="#/market/${m.id}">Market ${m.id}</a></dd></div>` : ""}
        <div><dt>Oracle event</dt><dd class="quiet">${local.event?.subject ?? shortId(d.event, 6, 6)}</dd></div>
        <div><dt>Escrow contract</dt><dd>${contractLink(escrowOf(id))}</dd></div>
        <div><dt>Oracle contract</dt><dd>${contractLink(d.oracle)}</dd></div>
        <div><dt>Locked</dt><dd>${local.txs.lock ? proof(local.txs.lock.hash) : missing}${lockedAt ? html`<br><span class="quiet" data-locked>${hhmm(lockedAt)}, ${dayLabel(lockedAt)}${row?.dueKnown ? (lockedAt < row.dueAt ? `, ${span(row.dueAt - lockedAt)} before it was due` : `, after it was due`) : ""}</span>` : ""}</dd></div>
        <div><dt>Released</dt><dd>${release ? proof(release.hash) : d.released ? missing : "Not yet"}</dd></div>
      </dl>
      ${local.txs.lock ? html`<p class="stake__note">These open Stellar Expert, which can run a few minutes behind and say "not found". The raw link has the same transaction straight away.</p>` : ""}`,
    );
  };

  const poll = async () => {
    try {
      const r = await readDeal(id);
      local.deal = r ?? null;
      if (r && req?.to === r.recipient) nameBooking(id, req.what);
      local.error = undefined;
      if (r) {
        const [[ev], cfg] = await Promise.all([readOracleEvents([r.event]), local.cfg ? Promise.resolve(local.cfg) : store?.oracleCfg ? Promise.resolve(store.oracleCfg) : readOracleConfig()]);
        local.event = ev;
        local.cfg = cfg;
      }
      render();
      if (r && local.market === undefined && !listed(r.event)) {
        // Older than the board reads. Looked up once: null means no market names it. A failed look-up is tried again with the next poll.
        local.market = await findMarket(r.event);
        render();
      }
      if (r) {
        local.refused ??= (await loadReceipts())?.refused[r.event];
        local.txs = await dealTxs(id);
        local.searched = true;
        render();
      }
    } catch (err) {
      local.error = "Testnet did not answer. Trying again every 10 s.";
      render();
    }
    if (alive && !(local.deal?.released && local.txs.release)) timer = setTimeout(poll, POLL_MS);
  };
  void poll();

  main.addEventListener("click", async (e) => {
    const copy = (e.target as HTMLElement).closest<HTMLButtonElement>("[data-copy]");
    if (copy) copy.textContent = await navigator.clipboard.writeText(location.href).then(() => "Copied", () => "Copy it from the address bar");
    if (!(e.target as HTMLElement).closest("[data-release]") || local.releasing) return;
    local.releaseError = undefined;
    local.releasing = "Releasing on testnet. Late Train pays the fee…";
    render();
    try {
      let hash: string;
      try {
        hash = await releaseViaRelay(id);
      } catch (err) {
        if (!(err instanceof RelayUnavailable) || wallet.get()?.kind !== "test") {
          throw err instanceof RelayUnavailable ? new Error("The fee sponsor is not running here. Use a test account to release it; it pays the fee in test XLM.") : err;
        }
        hash = (await wallet.releaseWithTestAccount(id, (t) => ((local.releasing = t), render()))).hash;
      }
      noteTx(id, "release", hash);
      local.txs = { ...local.txs, release: { hash, at: Math.floor(Date.now() / 1000), to: "" } };
      local.releasing = undefined;
      const r = await readDeal(id);
      if (r) local.deal = r;
    } catch (err) {
      local.releasing = undefined;
      const text = err instanceof Error ? err.message : String(err);
      local.releaseError = /NotFinal|#3\b/.test(text) ? "The arrival time is not final yet." : /Released|#4\b/.test(text) ? "Someone has already released this deposit." : wallet.explainEscrow(err);
    }
    render();
  });

  return {
    update(s) {
      store = s;
      render();
    },
    destroy() {
      alive = false;
      if (timer) clearTimeout(timer);
    },
  };
}
