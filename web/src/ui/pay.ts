/**
 * Pay on arrival (#/pay): lock testnet USDC for someone travelling on one open train. The arrival escrow
 * pays them if the train gets in within N minutes of its timetable, and refunds the payer otherwise.
 */
import { CONTRACTS, PRACTICE_VENUE } from "../config";
import { canReceiveUsdc, noteTx } from "../chain/escrow";
import { eventBytes } from "../chain/ledger";
import { DEFAULT_MINUTES, MAX_MINUTES, PRACTICE_REFUND, REFUND_AFTER, checkAmount, checkMinutes, checkRecipient, finishedTrains, maxDelaySeconds, practiceTrain, termsLine } from "../lib/escrow";
import { dayLabel, delay, hhmm, shortId, usd, usdcExact } from "../lib/format";
import { bookedHash, fits, requestProblem, wanted, type DepositRequest } from "../lib/request";
import { nextListingHint, toRow, type Row } from "../lib/model";
import * as wallet from "../wallet";
import { act } from "./accountbar";
import { setupProgress } from "./setup";
import type { State } from "../store";
import { cachedRecord, loadRecord } from "../chain/record";
import { finishedDeals } from "./record";
import { html, patch, type Html } from "./dom";
import { ATTRIBUTION, NOTICE, contractLink, syncLine, trainNames, type View } from "./parts";

const form = { market: undefined as number | undefined, other: false, recipient: "", amount: "0.20", minutes: String(DEFAULT_MINUTES) };

/** Who gets it: the practice venue until someone says it is for a real booking and pastes an address. */
const payTo = (): string => (form.other ? form.recipient : PRACTICE_VENUE);

/** The train picked last, kept after it closes so the page can say what happened to it. */
let picked: { id: number; words: string; closesAt: number; before: number } | undefined;

const pick = (r: Row) => ({ id: r.id, words: trainWords(r), closesAt: r.closesAt, before: Math.round((r.dueAt - r.closesAt) / 60) });

const trainWords = (r: Row): string => {
  const n = trainNames(r.train);
  return `${hhmm(r.dueAt)}${n.from ? ` from ${n.from}` : ""} to ${n.to}${dayLabel(r.dueAt) === dayLabel(Date.now() / 1000) ? "" : ` on ${dayLabel(r.dueAt)}`}`;
};

/** Trains someone can still be paid on: real, live, with stakes open (so the oracle has not decided). */
export function payableRows(s: State, now: number): Row[] {
  return [...s.markets.values()]
    .map((m) => toRow(m, now, s.oracle.get(m.id)))
    .filter((r) => r.state === "open" && !r.train.check && !r.train.replay)
    .sort((a, b) => a.dueAt - b.dueAt || a.id - b.id);
}

/** What a practice run is doing, said beside its buttons. Undefined when none is under way. */
let trying: { busy: boolean; text: string } | undefined;
const PRACTICE_AMOUNT = 2_000_000n;

/** The last late and last on time train, for a deposit whose end does not have to be waited for. */
function practiceRuns(s: State, now: number): Row[] {
  const done = finishedTrains([...s.markets.values()].filter((m) => { const t = toRow(m, now).train; return !t.check && !t.replay; }));
  return [done.late, done.onTime].flatMap((m) => (m ? [toRow(m, now, s.oracle.get(m.id))] : []));
}

function practiceBox(rows: Row[], s: State, now: number): Html {
  const runs = practiceRuns(s, now);
  if (rows.length === 0 && runs.length === 0) return html``;
  return html`<div class="practice pay__wide" data-practice-box>
    <p><b>Just trying it?</b> ${runs.length ? "See one through now, on a train that has already arrived. Test money, and it takes about half a minute." : "One press picks the next train and a pretend venue. It is all test money."}</p>
    <div class="practice__go">
      ${runs.map((r) => html`<button class="btn" type="button" data-try="${r.id}" ${trying?.busy ? html`disabled` : ""}><span>${hhmm(r.dueAt)} to ${trainNames(r.train).to}<small>${delay(r.arrivedAt - r.dueAt)}</small></span></button>`)}
      ${rows.length ? html`<button class="btn btn--quiet" type="button" data-act="practice">Fill in the next train instead</button>` : ""}
    </div>
    ${trying ? html`<p class="practice__say" role="status">${trying.busy && wallet.get()?.status === "working" ? (wallet.get()?.note ?? trying.text) : trying.text}</p>` : ""}
  </div>`;
}

function trainPicker(rows: Row[], s: State, now: number, req?: DepositRequest): Html {
  if (!s.loaded) return html`<p class="quiet">Reading open trains from testnet…</p>`;
  if (rows.length === 0 && req && wanted(req)) {
    return html`<div class="result pay__wide"><b>No open train ${wanted(req)} yet</b><p>Some trains are listed from the day before, most from about 40 minutes before they are due, and not every train is. Open this link again nearer the time.</p></div>`;
  }
  if (rows.length === 0) {
    return html`<div class="result"><b>No train is open right now</b><p>${nextListingHint(now)} </p></div>${finishedDeals(cachedRecord(), -1)}`;
  }
  return html`<fieldset class="pick">
    <legend>Train</legend>
    <div class="pick__rows">${rows.map((r) => {
      const n = trainNames(r.train);
      return html`<input type="radio" name="train" id="train-${r.id}" value="${r.id}">
      <label for="train-${r.id}" data-closes="${r.closesAt}"><b>${hhmm(r.dueAt)}</b><span>${n.to}<small>from ${n.from}</small></span><small class="pick__close">${dayLabel(r.dueAt) === dayLabel(now) ? "" : html`<b>${dayLabel(r.dueAt)}</b> `}Open until ${hhmm(r.closesAt)}</small></label>`;
    })}</div>
  </fieldset>`;
}

function setupButtons(acct: wallet.Wallet | undefined): Html {
  if (acct?.status === "working") return setupProgress(acct, "pay__go");
  if (acct) return html`<button class="btn btn--primary pay__go" type="button" data-act="finish">${wallet.setupLabel(acct)}</button>`;
  if (wallet.passkeysOffered()) {
    return html`<div class="pay__go stake__signin"><button class="btn btn--primary" type="button" data-act="signin">Sign in with a passkey</button><button class="btn" type="button" data-act="test">Use a test account</button></div>`;
  }
  return html`<button class="btn btn--primary pay__go" type="button" data-act="test">Use a test account</button>`;
}

function signerNote(acct: wallet.Wallet | undefined): string {
  if (acct?.status === "ready") {
    return acct.kind === "passkey"
      ? `You approve it once with your passkey (account ${shortId(acct.address)}). Late Train pays the network fee.`
      : `Paid from your test account, ${shortId(acct.address)}.`;
  }
  if (acct) return acct.note ?? "The account needs test money.";
  return wallet.passkeysOffered()
    ? "Use Face ID, a fingerprint or your device PIN. You get $0.50 of test money, and there is nothing to install or pay."
    : "A test account kept in this browser, with $0.50 of test money. Nothing to install or pay.";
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
    ${req ? requested(req) : practiceBox(rows, s, now)}
    ${trainPicker(rows, s, now, req)}
    ${req ? "" : html`<fieldset class="pick pick--plain pay__wide">
      <legend>Who is holding your booking?</legend>
      <div class="pick__rows">
        <input type="radio" name="payto" id="payto-practice" value="practice"><label for="payto-practice"><span>The practice venue<small>A test account of mine. What it gets goes to the next visitor.</small></span></label>
        <input type="radio" name="payto" id="payto-other" value="other"><label for="payto-other"><span>Someone else<small>You need their Stellar address, or a link they sent you.</small></span></label>
      </div>
    </fieldset>
    <div class="field pay__wide" data-other hidden>
      <label for="pay-to">Their Stellar address</label>
      <input id="pay-to" name="recipient" autocomplete="off" spellcheck="false" placeholder="G… or C…" aria-describedby="pay-to-note">
      <small id="pay-to-note" aria-live="polite" data-note-for="recipient"></small>
    </div>
    <div class="field">
      <label for="pay-amount">Deposit, test dollars</label>
      <input id="pay-amount" name="amount" inputmode="decimal" autocomplete="off" aria-describedby="pay-amount-note">
      <small id="pay-amount-note" aria-live="polite" data-note-for="amount"></small>
    </div>
    <div class="field">
      <label for="pay-minutes">On time means within, minutes</label>
      <input id="pay-minutes" name="minutes" inputmode="numeric" autocomplete="off" aria-describedby="pay-minutes-note">
      <small id="pay-minutes-note" aria-live="polite" data-note-for="minutes"></small>
    </div>`}
    <p class="terms pay__wide" data-terms aria-live="polite"></p>
    ${ready ? html`<button class="btn btn--primary pay__go" type="submit" data-go>Leave the deposit</button>` : setupButtons(acct)}
    ${acct?.status === "working" ? "" : html`<p class="stake__note pay__wide">${signerNote(acct)}</p>`}
    <p class="stake__note pay__wide" data-result role="status"></p>
  </form>`;
}

/** Whether a box holds enough to say it is wrong while someone is still typing: "0." could become 0.20. */
function settled(name: string, v: string): boolean {
  if (name === "recipient") return v.trim().length >= 56;
  return name === "amount" ? !/^\s*0?[.,]?0?\s*$/.test(v) : v.trim() !== "";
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
    recipient: checkRecipient(payTo(), acct?.address),
    amount: checkAmount(form.amount, acct?.status === "ready" ? acct.usdc : undefined),
    minutes: checkMinutes(form.minutes),
  };
}

/** "The 11:35 from Kingston to Clapham Junction closed at 11:25." when the picked train has gone, else nothing. */
function closedWords(rows: Row[]): string | undefined {
  if (!picked || picked.id !== form.market || rows.some((r) => r.id === picked!.id)) return undefined;
  return `The ${picked.words} closed at ${hhmm(picked.closesAt)}: deposits stop ${picked.before} ${picked.before === 1 ? "minute" : "minutes"} before it is due. ${rows.length ? "Pick another above." : "The next ones are listed soon."}`;
}

/** Keeps the notes, the terms line and the button in step with what is typed, without re-rendering the form. */
function syncForm(root: HTMLElement, rows: Row[], touched: Set<string>, req?: DepositRequest): void {
  const f = root.querySelector<HTMLFormElement>("[data-pay]");
  if (!f) return;
  const c = check(rows);
  const other = f.querySelector<HTMLElement>("[data-other]");
  if (other) other.hidden = !form.other;
  const note = (name: string, r: { ok: boolean; error?: string }, ok: string) => {
    const el = f.querySelector<HTMLElement>(`[data-note-for=${name}]`);
    const input = f.querySelector<HTMLInputElement>(`[name=${name}]`);
    if (!el || !input) return;
    const show = touched.has(name) && !r.ok;
    el.textContent = show ? (r as { error: string }).error : ok;
    input.setAttribute("aria-invalid", String(show));
  };
  note("recipient", c.recipient, "Whoever holds your booking can send you a link with this filled in.");
  note("amount", c.amount, "Held by a contract until the train is in. It can only go to the venue or back to you.");
  note("minutes", c.minutes, `You choose here. When a venue sends you a link, the venue sets it. Up to ${MAX_MINUTES}.`);
  const terms = f.querySelector<HTMLElement>("[data-terms]")!;
  const go = f.querySelector<HTMLButtonElement>("[data-go]");
  const all = c.row && c.recipient.ok && c.amount.ok && c.minutes.ok;
  // A request fixes the boxes, so what is wrong with it for this account is said here or nowhere.
  const problem = req ? requestProblem(req, wallet.get()) : undefined;
  if (problem) terms.textContent = problem;
  else if (c.row && c.recipient.ok && c.amount.ok && c.minutes.ok) {
    const n = trainNames(c.row.train);
    terms.textContent = termsLine({ recipient: c.recipient.value, amount: c.amount.value, dueAt: c.row.dueAt, now: Math.floor(Date.now() / 1000), to: n.to, from: n.from, ...(c.recipient.value === PRACTICE_VENUE ? { name: "the practice venue" } : {}), maxDelay: c.minutes.value * 60, refundAt: c.row.dueAt + REFUND_AFTER });
  } else {
    // What is wrong with a box is said under that box and nowhere else. This line says which one to look at.
    terms.textContent = rows.length === 0 ? (closedWords(rows) ?? "There is no train to pick yet.") : !c.row ? (closedWords(rows) ?? "Pick a train above.") : `The terms show here once ${!c.recipient.ok ? "their address is" : !c.amount.ok ? "the deposit is" : "the minutes are"} right.`;
  }
  if (go) {
    go.textContent = c.amount.ok && c.row ? `Leave ${usd(c.amount.value)} on the ${hhmm(c.row.dueAt)} to ${trainNames(c.row.train).to}` : "Leave the deposit";
    if (go.getAttribute("aria-busy") !== "true") go.disabled = !all;
  }
}

function aside(): Html {
  return html`<aside class="panel" aria-labelledby="who-title">
    <header class="panel__head"><h2 id="who-title">How it works</h2></header>
    <div class="panel__body">
      <p>You're booked at a restaurant near the station and coming by train. They want a deposit in case you don't turn up. You want it back if the train is what stops you.</p>
      <ul class="uses">
        <li><b>In on time:</b> they get the deposit. If you turn up, it comes off your bill. That part is between you: the contract only checks the train.</li>
        <li><b>Late or cancelled:</b> it comes back to you. Nobody has to approve it.</li>
        <li><b>No answer in six hours:</b> it comes back to you.</li>
        <li><b>Changing trains?</b> Pick the last one. Only the train you pick is checked, so a missed connection does not bring it back.</li>
      </ul>
      <p>Holding the booking? <a href="#/ask">Ask for a deposit</a> with a link. Left or been left one already? <a href="#/deposits">See your deposits</a>.</p>
      <p>The venue chooses how late counts, and puts it in the link it sends you.</p>
      <details class="how"><summary>Where the money sits</summary>
      <p>In an escrow contract on Stellar testnet. It asks an oracle contract whether the train was late, and the oracle answers only when two reporters agree. Then anyone can release the money, and my keeper does it within a minute or two. Nobody, me included, can send it anywhere else.</p>
      <dl class="facts">
        <div><dt>Escrow contract</dt><dd>${contractLink(CONTRACTS.escrow)}</dd></div>
        <div><dt>Oracle contract</dt><dd>${contractLink(CONTRACTS.oracle)}</dd></div>
        <div><dt>Token</dt><dd>Testnet USDC</dd></div>
      </dl></details>
    </div>
  </aside>`;
}

export function mountPay(main: HTMLElement, market?: number, req?: DepositRequest): View {
  if (market !== undefined) form.market = market;
  picked = undefined;
  if (req) Object.assign(form, { other: true, recipient: req.to, amount: usdcExact(req.amount), minutes: String(req.minutes) });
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
    const to = f.querySelector<HTMLInputElement>(form.other ? "#payto-other" : "#payto-practice");
    if (to) to.checked = true;
    set("#pay-to", form.recipient);
    set("#pay-amount", form.amount);
    set("#pay-minutes", form.minutes);
  }

  main.addEventListener("change", (e) => {
    const t = e.target as HTMLInputElement;
    if (t.name === "train") {
      form.market = Number(t.value);
      syncForm(main, rows, touched, req);
    }
    if (t.name === "payto") {
      form.other = t.value === "other";
      syncForm(main, rows, touched, req);
      if (form.other) main.querySelector<HTMLInputElement>("#pay-to")?.focus();
    }
  });
  main.addEventListener("input", (e) => {
    const t = e.target as HTMLInputElement;
    if (t.name === "recipient" || t.name === "amount" || t.name === "minutes") {
      form[t.name] = t.value;
      if (settled(t.name, t.value)) touched.add(t.name);
      syncForm(main, rows, touched, req);
    }
  });
  main.addEventListener("focusout", (e) => {
    const t = e.target as HTMLInputElement;
    if (t.name === "recipient" || t.name === "amount" || t.name === "minutes") {
      if (t.value !== "") touched.add(t.name);
      syncForm(main, rows, touched, req);
    }
  });
  /** Leaves a practice deposit on a train already in. With no account yet, it makes a throwaway one first. */
  async function tryOne(id: number): Promise<void> {
    const m = s0?.markets.get(id);
    if (!m || trying?.busy) return;
    const say = (text: string, busy = true) => {
      trying = { busy, text };
      if (s0 && alive) view.update(s0);
    };
    try {
      if (wallet.get()?.status !== "ready") {
        say("Making a throwaway test account first, about 15 seconds.");
        await (wallet.get() ? wallet.finishSetup() : wallet.useTestAccount());
        const w = wallet.get();
        if (w?.status !== "ready") return say(w?.note ?? "The test account did not finish. Try again in a moment.", false);
      }
      say("Leaving a $0.20 deposit…");
      const r = await wallet.lock(
        { recipient: PRACTICE_VENUE, amount: PRACTICE_AMOUNT, event: eventBytes(m.event), maxDelay: maxDelaySeconds(DEFAULT_MINUTES), refundAt: BigInt(Math.floor(Date.now() / 1000) + PRACTICE_REFUND) },
        (text) => say(text),
      );
      noteTx(r.id, "lock", r.hash);
      trying = undefined;
      if (alive) location.hash = `#/pay/${r.id}`;
    } catch (err) {
      say(wallet.explainEscrow(err), false);
    }
  }

  main.addEventListener("click", (e) => {
    const run = (e.target as HTMLElement).closest<HTMLElement>("[data-try]")?.dataset.try;
    if (run !== undefined) return void tryOne(Number(run));
    const name = (e.target as HTMLElement).closest<HTMLElement>("[data-act]")?.dataset.act;
    if (name === "practice") {
      // A train already picked is kept while it is still open.
      if (!rows.some((r) => r.id === form.market)) form.market = practiceTrain(rows, Math.floor(Date.now() / 1000))?.id;
      Object.assign(form, { other: false, recipient: "", amount: "0.20", minutes: String(DEFAULT_MINUTES) });
      touched.clear();
      fillIn();
      syncForm(main, rows, touched, req);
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
    syncForm(main, rows, touched, req);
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
      out.textContent = "Checking they can be paid…";
      if ((await canReceiveUsdc(c.recipient.value)) === false) {
        out.textContent = "That account is not set up to receive testnet USDC, so it could not be paid. Ask them to add a USDC trustline, or to make an account here with a passkey.";
        return;
      }
      const r = await wallet.lock(
        { recipient: c.recipient.value, amount: c.amount.value, event: eventBytes(m.event), maxDelay: maxDelaySeconds(c.minutes.value), refundAt: BigInt(c.row.dueAt + REFUND_AFTER) },
        (text) => (out.textContent = text),
      );
      noteTx(r.id, "lock", r.hash);
      location.hash = req ? bookedHash(r.id, req) : `#/pay/${r.id}`;
    } catch (err) {
      out.textContent = wallet.explainEscrow(err);
    } finally {
      go.removeAttribute("aria-busy");
      if (go.isConnected) syncForm(main, rows, touched, req);
    }
  });

  let s0: State | undefined;
  /** Whether the finished deposits to show when no train is open have been asked for. */
  let finished = false;
  let alive = true;
  const view: View = {
    update(s) {
      s0 = s;
      const now = Math.floor(Date.now() / 1000);
      rows = payableRows(s, now).filter((r) => !req || fits(req, { toCrs: r.train.toCrs, dueAt: r.dueAt }, now));
      // A train picked on an earlier screen may not be one this link asks for.
      if (req && s.loaded && form.market !== undefined && picked?.id !== form.market && !rows.some((r) => r.id === form.market)) form.market = undefined;
      if (form.market !== undefined && !rows.some((r) => r.id === form.market) && s.count !== undefined && form.market >= s.count) form.market = undefined;
      const at = rows.find((r) => r.id === form.market);
      // A link to a train that has closed says so too, not only one that closes while the page is open.
      const gone = !at && !req && form.market !== undefined && picked?.id !== form.market ? s.markets.get(form.market) : undefined;
      if (at) picked = pick(at);
      else if (gone) picked = pick(toRow(gone, now, s.oracle.get(gone.id)));
      if (s.loaded && rows.length === 0 && !finished) {
        finished = true;
        void loadRecord().catch(() => undefined);
      }
      patch(region("sync"), syncLine(s));
      const markup = payForm(rows, s, now, req);
      const before = region("form").dataset.html;
      // The form is drawn again as an account is set up, which must not take the cursor out of a box.
      const typing = document.activeElement instanceof HTMLInputElement && region("form").contains(document.activeElement) ? document.activeElement : undefined;
      const [inId, caret] = [typing?.id, typing?.type === "radio" ? null : typing?.selectionStart];
      patch(region("form"), markup);
      if (before !== markup.value) {
        fillIn();
        const box = inId ? region("form").querySelector<HTMLInputElement>(`#${inId}`) : null;
        box?.focus({ preventScroll: true });
        if (caret != null) box?.setSelectionRange(caret, caret);
      }
      syncForm(main, rows, touched, req);
    },
    destroy() {
      alive = false;
    },
  };
  return view;
}
