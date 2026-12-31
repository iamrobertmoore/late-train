/**
 * One account's deposits (#/deposits, #/deposits?to=ADDRESS): what a venue has been left, on which train, and whether it
 * has been paid or sent back. Read from the escrow by the browser. Anyone can open anyone's: it is all public already.
 */
import { PRACTICE_VENUE } from "../config";
import { readAnswers, readDeposits, readTrains } from "../chain/deposits";
import { depositsOf, type DepositRow } from "../lib/deposits";
import type { DealRecord } from "../lib/escrow";
import { dayLabel, hhmm, hhmmss, shortId, usd } from "../lib/format";
import { toRow, type MarketRecord, type OracleRecord } from "../lib/model";
import * as wallet from "../wallet";
import { act } from "./accountbar";
import { bookingName } from "./bookings";
import { html, patch, type Html } from "./dom";
import { ATTRIBUTION, NOTICE, trainNames, type View } from "./parts";

const EVERY_MS = 20_000;
/** Deposits shown before "Show all". */
const FIRST = 12;

export function mountDeposits(main: HTMLElement, address?: string): View {
  document.title = "Deposits: Late Train";
  main.innerHTML = html`
    <nav class="crumbs" aria-label="Breadcrumb"><a href="#/">Board</a> <span aria-hidden="true">/</span> <a href="#/pay">Pay on arrival</a> <span aria-hidden="true">/</span> <span aria-current="page">Deposits</span></nav>
    <section class="panel" aria-labelledby="deposits-title">
      <header class="panel__head"><h1 id="deposits-title" tabindex="-1" data-region="title">Deposits</h1><p data-region="sync" aria-live="polite"></p></header>
      <div class="panel__body" data-region="body"></div>
    </section>
    <div class="plain"><p>${ATTRIBUTION}</p><p><strong>${NOTICE}</strong></p></div>`.value;

  const region = (name: string) => main.querySelector<HTMLElement>(`[data-region=${name}]`)!;
  const trains = new Map<string, MarketRecord | null>();
  let deals: DealRecord[] | undefined;
  let answers = new Map<string, OracleRecord>();
  let readAt: number | undefined;
  let error = false;
  let all = false;
  let alive = true;
  let reading = false;
  let again = false;
  let timer: ReturnType<typeof setTimeout> | undefined;

  const mine = () => wallet.get()?.address || undefined;
  const whose = () => address ?? mine();

  function train(event: string): string {
    const m = trains.get(event);
    if (m === undefined) return "Looking up the train…";
    if (m === null) return "Its train is not on the board";
    const r = toRow(m, Math.floor(Date.now() / 1000), answers.get(event));
    const n = trainNames(r.train);
    return `${hhmm(r.dueAt)} to ${n.to}, ${dayLabel(r.dueAt).replaceAll(" ", "\u00a0")}`;
  }

  function table(rows: DepositRow[], caption: string): Html {
    return html`<table class="data">
      <caption>${caption}</caption>
      <thead><tr><th scope="col">Deposit</th><th scope="col">What happened</th><th scope="col" class="num">Amount</th></tr></thead>
      <tbody>${rows.slice(0, all ? undefined : FIRST).map((d) => {
        const name = bookingName(d.id);
        return html`<tr data-deposit="${d.id}"><td><a href="#/pay/${d.id}">${name ?? `Deposit ${d.id}`}</a><br><small class="quiet">${name ? `Deposit ${d.id}. ` : ""}${train(d.event)}</small></td><td>${d.title}${d.practice ? html`<br><small class="quiet">Practice run</small>` : ""}</td><td class="num">${usd(d.amount)}<br><small class="quiet">${Math.round(d.maxDelay / 60)}\u00a0min limit</small></td></tr>`;
      })}</tbody>
    </table>${all || rows.length <= FIRST ? "" : html`<p><button class="btn btn--small" type="button" data-more>Show all ${rows.length}</button></p>`}`;
  }

  function signIn(): Html {
    const passkeys = wallet.passkeysOffered();
    return html`<p>Sign in to see what has been left for you, and what you have left. <button class="btn btn--small" type="button" data-act="${passkeys ? "signin" : "test"}">${passkeys ? "Sign in with a passkey" : "Use a test account"}</button></p>
      <p class="quiet">Or look at <a href="#/deposits?to=${PRACTICE_VENUE}">the practice venue's</a>, to see what a restaurant would see.</p>`;
  }

  function render() {
    if (!alive) return;
    const a = whose();
    const own = a !== undefined && a === mine();
    patch(region("title"), html`${a === PRACTICE_VENUE ? "Deposits for the practice venue" : own ? "Your deposits" : "Deposits"}`);
    patch(region("sync"), !a ? html`` : error ? html`<span class="sync__err">Testnet did not answer. Trying again.</span>` : readAt ? html`Read from testnet at ${hhmmss(readAt)}` : html`Reading the escrow on testnet…`);
    if (!a) return patch(region("body"), signIn());
    if (!deals) return patch(region("body"), html`<p class="quiet">Reading the escrow…</p>`);
    const d = depositsOf(a, deals, answers, Math.floor(Date.now() / 1000));
    const none = d.toYou.length + d.byYou.length === 0;
    patch(
      region("body"),
      html`${none ? "" : html`<div class="plates">
          <div><small>Locked for ${own ? "you" : "it"} now</small><b>${usd(d.held)}</b></div>
          <div><small>Paid to ${own ? "you" : "it"} so far</small><b>${usd(d.paid)}</b></div>
          <div><small>Deposits left for ${own ? "you" : "it"}</small><b>${d.toYou.length}</b></div>
        </div>`}
        ${none ? html`<p><b>None yet.</b> <a href="#/ask">Ask for a deposit</a> and send the link. What people leave shows up here.</p>` : ""}
        ${d.toYou.length ? table(d.toYou, own ? "Left for you" : "Left for this account") : ""}
        ${d.byYou.length ? table(d.byYou, own ? "Left by you" : "Left by this account") : ""}
        <p class="quiet">Account <code>${shortId(a, 6, 6)}</code>. Read from the escrow contract by your browser. The contract does not hold what a booking is called: a name shows here once you have opened that deposit's link in this browser.</p>`,
    );
  }

  async function read() {
    clearTimeout(timer);
    if (reading) return void (again = true);
    const a = whose();
    if (a) {
      reading = true;
      try {
        const got = await readDeposits();
        const events = [...new Set(got.filter((d) => d.recipient === a || d.sender === a).map((d) => d.event))];
        answers = await readAnswers(events);
        deals = got;
        readAt = Math.floor(Date.now() / 1000);
        error = false;
        render();
        const missing = events.filter((e) => !trains.has(e));
        if (missing.length) {
          const found = await readTrains(missing);
          for (const e of missing) trains.set(e, found.get(e) ?? null);
        }
      } catch {
        error = true;
      }
      reading = false;
    }
    render();
    if (!alive) return;
    if (again) {
      again = false;
      return void read();
    }
    timer = setTimeout(() => void read(), EVERY_MS);
  }

  main.addEventListener("click", (e) => {
    const t = e.target as HTMLElement;
    if (t.closest("[data-more]")) {
      all = true;
      render();
    }
    const name = t.closest<HTMLElement>("[data-act]")?.dataset.act;
    if (name) void act(name);
  });

  let shown = whose();
  render();
  void read();
  return {
    update() {
      if (whose() === shown) return;
      // Someone signed in or out while the page was open.
      shown = whose();
      readAt = undefined;
      deals = undefined;
      render();
      void read();
    },
    destroy() {
      alive = false;
      clearTimeout(timer);
    },
  };
}
