/**
 * Pay on arrival (#/pay): lock testnet USDC for someone travelling on one open train. The arrival escrow
 * pays them if the train gets in within N minutes of its timetable, and refunds the payer otherwise.
 */
import { CONTRACTS, PRACTICE_VENUE } from "../config";
import { canReceiveUsdc, noteTx } from "../chain/escrow";
import { eventBytes } from "../chain/ledger";
import { DEFAULT_MINUTES, MAX_MINUTES, REFUND_AFTER, checkAmount, checkMinutes, checkRecipient, maxDelaySeconds, practiceTrain, termsLine } from "../lib/escrow";
import { hhmm, shortId, usd, usdcExact } from "../lib/format";
import { fits, wanted, type DepositRequest } from "../lib/request";
import { nextListingHint, toRow, type Row } from "../lib/model";
import * as wallet from "../wallet";
import { act } from "./accountbar";
import type { State } from "../store";
import { html, patch, type Html } from "./dom";
import { ATTRIBUTION, NOTICE, contractLink, syncLine, trainNames, type View } from "./parts";

const form = { market: undefined as number | undefined, recipient: "", amount: "0.20", minutes: String(DEFAULT_MINUTES) };

/** Trains someone can still be paid on: real, live, with stakes open (so the oracle has not decided). */
export function payableRows(s: State, now: number): Row[] {
  return [...s.markets.values()]
    .map((m) => toRow(m, now, s.oracle.get(m.id)))
    .filter((r) => r.state === "open" && !r.train.check && !r.train.replay)
    .sort((a, b) => a.dueAt - b.dueAt || a.id - b.id);
}

function trainPicker(rows: Row[], s: State, now: number, req?: DepositRequest): Html {
  if (!s.loaded) return html`<p class="quiet">Reading open trains from testnet…</p>`;
  if (rows.length === 0 && req && wanted(req)) {
    return html`<div class="result pay__wide"><b>No open train ${wanted(req)} yet</b><p>Trains are listed from about eight hours to ten minutes before they are due, and not every train is. Open this link again nearer the time.</p></div>`;
  }
  if (rows.length === 0) {
    return html`<div class="result"><b>No train is open right now</b><p>${nextListingHint(now)} Each train can take a payment until a couple of minutes before it is due.</p></div>`;
  }
  return html`<fieldset class="pick">
    <legend>Train</legend>
    <div class="pick__rows">${rows.map((r) => {
      const n = trainNames(r.train);
      return html`<input type="radio" name="train" id="train-${r.id}" value="${r.id}">
      <label for="train-${r.id}" data-closes="${r.closesAt}"><b>${hhmm(r.dueAt)}</b><span>${n.to}<small>from ${n.from}</small></span><small class="pick__close">Open until ${hhmm(r.closesAt)}</small></label>`;
    })}</div>
  </fieldset>`;
}

function setupButtons(acct: wallet.Wallet | undefined): Html {
  if (acct?.status === "working") return html`<button class="btn btn--primary pay__go" type="button" disabled aria-busy="true">Setting up…</button>`;
  if (acct) return html`<button class="btn btn--primary pay__go" type="button" data-act="finish">Finish account setup</button>`;
  if (wallet.passkeysOffered()) {
    return html`<div class="pay__go stake__signin"><button class="btn btn--primary" type="button" data-act="signin">Sign in with a passkey</button><button class="btn" type="button" data-act="test">Use a test account</button></div>`;
  }
  return html`<button class="btn btn--primary pay__go" type="button" data-act="test">Use a test account</button>`;
}

function signerNote(acct: wallet.Wallet | undefined): string {
  if (acct?.status === "ready") {
    return acct.kind === "passkey"
      ? `One passkey prompt for account ${shortId(acct.address)}. Late Train pays the network fee.`
      : `Signed by your test account ${shortId(acct.address)}, which pays the fee in test XLM.`;
  }
  if (acct) return acct.note ?? "The account needs testnet USDC.";
  return wallet.passkeysOffered()
    ? "A passkey makes a testnet account with 0.5 testnet USDC. No seed phrase, no XLM, no fees to pay."
    : "A throwaway testnet account, kept in this browser, funded with test XLM and 0.5 testnet USDC.";
}

/** What the link asks for, in place of the boxes. The words are the sender's, so the address is shown to check. */
function requested(r: DepositRequest): Html {
  return html`<div class="result pay__wide"><b>${r.what}</b>
    <p>${usd(r.amount)} deposit to <code>${shortId(r.to, 6, 6)}</code>, kept if your train is no more than ${r.minutes} min late.</p>
    ${wanted(r) ? html`<p>For a train <b class="pay__wanted">${wanted(r)}</b>. Only those are shown.</p>` : ""}
    <p>These words came with the link. ${r.to === PRACTICE_VENUE ? "This one pays the practice venue, a test account of mine." : "Check the address with whoever sent it."} <a href="#/pay">Fill it in yourself</a></p>
  </div>`;
}

function payForm(rows: Row[], s: State, now: number, req?: DepositRequest): Html {
  const acct = wallet.get();
  const ready = acct?.status === "ready";
  return html`<form class="pay" data-pay novalidate>
    ${req ? requested(req) : rows.length > 0 ? html`<p class="practice pay__wide"><span>Just trying it?</span><button class="btn btn--small" type="button" data-act="practice">Fill in a practice booking</button></p>` : ""}
    ${trainPicker(rows, s, now, req)}
    ${req ? "" : html`<div class="field pay__wide">
      <label for="pay-to">Pay to, a Stellar address</label>
      <input id="pay-to" name="recipient" autocomplete="off" spellcheck="false" placeholder="G… or C…" aria-describedby="pay-to-note">
      <small id="pay-to-note" data-note-for="recipient"></small>
    </div>
    <div class="field">
      <label for="pay-amount">Amount, testnet USDC</label>
      <input id="pay-amount" name="amount" inputmode="decimal" autocomplete="off" aria-describedby="pay-amount-note">
      <small id="pay-amount-note" data-note-for="amount"></small>
    </div>
    <div class="field">
      <label for="pay-minutes">Arrives within, minutes</label>
      <input id="pay-minutes" name="minutes" inputmode="numeric" autocomplete="off" aria-describedby="pay-minutes-note">
      <small id="pay-minutes-note" data-note-for="minutes"></small>
    </div>`}
    <p class="terms pay__wide" data-terms aria-live="polite"></p>
    ${ready ? html`<button class="btn btn--primary pay__go" type="submit" data-go>Lock it</button>` : setupButtons(acct)}
    <p class="stake__note pay__wide">${signerNote(acct)}</p>
    <p class="stake__note pay__wide" data-result role="status"></p>
  </form>`;
}

interface Checked {
  row?: Row;
  recipient: ReturnType<typeof checkRecipient>;
  amount: ReturnType<typeof checkAmount>;
  minutes: ReturnType<typeof checkMinutes>;
}

function check(rows: Row[]): Checked {
  const acct = wallet.get();
  return {
    row: rows.find((r) => r.id === form.market),
    recipient: checkRecipient(form.recipient, acct?.address),
    amount: checkAmount(form.amount, acct?.status === "ready" ? acct.usdc : undefined),
    minutes: checkMinutes(form.minutes),
  };
}

/** Keeps the notes, the terms line and the button in step with what is typed, without re-rendering the form. */
function syncForm(root: HTMLElement, rows: Row[], touched: Set<string>): void {
  const f = root.querySelector<HTMLFormElement>("[data-pay]");
  if (!f) return;
  const c = check(rows);
  const note = (name: string, r: { ok: boolean; error?: string }, ok: string) => {
    const el = f.querySelector<HTMLElement>(`[data-note-for=${name}]`);
    const input = f.querySelector<HTMLInputElement>(`[name=${name}]`);
    if (!el || !input) return;
    const show = touched.has(name) && !r.ok;
    el.textContent = show ? (r as { error: string }).error : ok;
    input.setAttribute("aria-invalid", String(show));
  };
  note("recipient", c.recipient, form.recipient === PRACTICE_VENUE ? "The practice venue, a test account of mine. What it gets goes to the next visitor." : "The account of whoever holds your booking. They can send you a link with this filled in.");
  note("amount", c.amount, "Held by the escrow contract until the train is decided.");
  note("minutes", c.minutes, `How late still counts as in time, up to ${MAX_MINUTES}.`);
  const terms = f.querySelector<HTMLElement>("[data-terms]")!;
  const go = f.querySelector<HTMLButtonElement>("[data-go]");
  const all = c.row && c.recipient.ok && c.amount.ok && c.minutes.ok;
  if (c.row && c.recipient.ok && c.amount.ok && c.minutes.ok) {
    const n = trainNames(c.row.train);
    terms.textContent = termsLine({ recipient: c.recipient.value, amount: c.amount.value, due: hhmm(c.row.dueAt), to: n.to, maxDelay: c.minutes.value * 60, refundAt: c.row.dueAt + REFUND_AFTER });
  } else {
    terms.textContent = !c.amount.ok && c.recipient.ok && c.row ? c.amount.error : rows.length === 0 ? "There is no train to pick yet." : !c.row ? "Pick a train above." : !c.recipient.ok ? (form.recipient.trim() === "" ? "Paste who to pay." : c.recipient.error) : "Check the amount and the minutes.";
  }
  if (go) {
    go.textContent = c.amount.ok && c.row ? `Lock ${usd(c.amount.value)} on the ${hhmm(c.row.dueAt)}` : "Lock it";
    if (go.getAttribute("aria-busy") !== "true") go.disabled = !all;
  }
}

function aside(): Html {
  return html`<aside class="panel" aria-labelledby="who-title">
    <header class="panel__head"><h2 id="who-title">Who it is for</h2><p>Arrival escrow</p></header>
    <div class="panel__body">
      <p>A restaurant near a station, or anyone holding a booking for someone coming by train. The money is locked before you set off, so if you don't turn up off an on-time train they are already paid. All they give up is the deposit when the train is late, and they choose how late counts.</p>
      <ul class="uses">
        <li><b>In on time:</b> they get the deposit. If you turn up, it comes off your bill. That part is between you: the contract only checks the train.</li>
        <li><b>Late or cancelled:</b> it comes back to you. Nobody has to agree it.</li>
        <li><b>No answer in six hours:</b> it comes back to you.</li>
      </ul>
      <p>Holding the booking? <a href="#/ask">Ask for a deposit</a> with a link.</p>
      <p class="quiet">The escrow asks the oracle that settles the board. Once it has an answer anyone can release the money, and my keeper does it within a minute or two. Nobody, me included, can send it anywhere else.</p>
      <dl class="facts">
        <div><dt>Escrow contract</dt><dd>${contractLink(CONTRACTS.escrow)}</dd></div>
        <div><dt>Oracle contract</dt><dd>${contractLink(CONTRACTS.oracle)}</dd></div>
        <div><dt>Token</dt><dd>Testnet USDC</dd></div>
      </dl>
    </div>
  </aside>`;
}

export function mountPay(main: HTMLElement, market?: number, req?: DepositRequest): View {
  if (market !== undefined) form.market = market;
  if (req) Object.assign(form, { recipient: req.to, amount: usdcExact(req.amount), minutes: String(req.minutes) });
  const touched = new Set<string>();
  main.innerHTML = html`
    <nav class="crumbs" aria-label="Breadcrumb"><a href="#/">Board</a> <span aria-hidden="true">/</span> <span aria-current="page">Pay on arrival</span></nav>
    <div class="split">
      <section class="panel" aria-labelledby="pay-title">
        <header class="panel__head"><div><h1 id="pay-title" tabindex="-1">Pay on arrival</h1></div><p data-region="sync"></p></header>
        <div class="panel__body">
          <p class="pay__lead">Leave a deposit that comes back if your train is late.</p>
          <div data-region="form"></div>
        </div>
      </section>
      ${aside()}
    </div>
    <div class="plain"><p>${ATTRIBUTION}</p><p><strong>${NOTICE}</strong></p></div>`.value;
  document.title = "Pay on arrival: Late Train";

  const region = (name: string) => main.querySelector<HTMLElement>(`[data-region=${name}]`)!;
  let rows: Row[] = [];

  /** Puts what is held in `form` into the boxes, after a render or a practice fill. */
  function fillIn(): void {
    const f = region("form");
    const pick = form.market !== undefined ? f.querySelector<HTMLInputElement>(`#train-${form.market}`) : null;
    if (pick) pick.checked = true;
    const set = (sel: string, v: string) => {
      const el = f.querySelector<HTMLInputElement>(sel);
      if (el) el.value = v;
    };
    set("#pay-to", form.recipient);
    set("#pay-amount", form.amount);
    set("#pay-minutes", form.minutes);
  }

  main.addEventListener("change", (e) => {
    const t = e.target as HTMLInputElement;
    if (t.name === "train") {
      form.market = Number(t.value);
      syncForm(main, rows, touched);
    }
  });
  main.addEventListener("input", (e) => {
    const t = e.target as HTMLInputElement;
    if (t.name === "recipient" || t.name === "amount" || t.name === "minutes") {
      form[t.name] = t.value;
      syncForm(main, rows, touched);
    }
  });
  main.addEventListener("focusout", (e) => {
    const t = e.target as HTMLInputElement;
    if (t.name === "recipient" || t.name === "amount" || t.name === "minutes") {
      if (t.value !== "") touched.add(t.name);
      syncForm(main, rows, touched);
    }
  });
  main.addEventListener("click", (e) => {
    const name = (e.target as HTMLElement).closest<HTMLElement>("[data-act]")?.dataset.act;
    if (name === "practice") {
      form.market = practiceTrain(rows, Math.floor(Date.now() / 1000))?.id;
      Object.assign(form, { recipient: PRACTICE_VENUE, amount: "0.20", minutes: String(DEFAULT_MINUTES) });
      touched.clear();
      fillIn();
      syncForm(main, rows, touched);
      main.querySelector("[data-terms]")?.scrollIntoView({ block: "center", behavior: matchMedia("(prefers-reduced-motion: reduce)").matches ? "auto" : "smooth" });
    } else if (name) void act(name);
  });
  main.addEventListener("submit", async (e) => {
    e.preventDefault();
    const f = e.target as HTMLFormElement;
    const out = f.querySelector<HTMLElement>("[data-result]")!;
    const go = f.querySelector<HTMLButtonElement>("[data-go]");
    if (!go) return;
    for (const k of ["recipient", "amount", "minutes"]) touched.add(k);
    syncForm(main, rows, touched);
    const c = check(rows);
    if (!c.row || !c.recipient.ok || !c.amount.ok || !c.minutes.ok) {
      f.querySelector<HTMLInputElement>("[aria-invalid=true]")?.focus();
      return;
    }
    const m = s0?.markets.get(c.row.id);
    if (!m) return;
    go.disabled = true;
    go.setAttribute("aria-busy", "true");
    try {
      out.textContent = "Checking the recipient can hold testnet USDC…";
      if ((await canReceiveUsdc(c.recipient.value)) === false) {
        out.textContent = "That account has no testnet USDC trustline, so the escrow could not pay it. Ask them to add one, or pay a passkey account (C…).";
        return;
      }
      const r = await wallet.lock(
        { recipient: c.recipient.value, amount: c.amount.value, event: eventBytes(m.event), maxDelay: maxDelaySeconds(c.minutes.value), refundAt: BigInt(c.row.dueAt + REFUND_AFTER) },
        (text) => (out.textContent = text),
      );
      noteTx(r.id, "lock", r.hash);
      location.hash = `#/pay/${r.id}`;
    } catch (err) {
      out.textContent = wallet.explainEscrow(err);
    } finally {
      go.removeAttribute("aria-busy");
      if (go.isConnected) syncForm(main, rows, touched);
    }
  });

  let s0: State | undefined;
  return {
    update(s) {
      s0 = s;
      const now = Math.floor(Date.now() / 1000);
      rows = payableRows(s, now).filter((r) => !req || fits(req, { toCrs: r.train.toCrs, due: hhmm(r.dueAt) }));
      // A train picked on an earlier screen may not be one this link asks for.
      if (req && s.loaded && form.market !== undefined && !rows.some((r) => r.id === form.market)) form.market = undefined;
      if (form.market !== undefined && !rows.some((r) => r.id === form.market) && s.count !== undefined && form.market >= s.count) form.market = undefined;
      patch(region("sync"), syncLine(s));
      const markup = payForm(rows, s, now, req);
      const before = region("form").dataset.html;
      patch(region("form"), markup);
      if (before !== markup.value) fillIn();
      syncForm(main, rows, touched);
    },
  };
}
