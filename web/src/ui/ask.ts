/** Ask for a deposit (#/ask): a venue fills in who it is for and how much, and gets a link to send. Nothing is sent or signed. */
import { DEFAULT_MINUTES, MAX_MINUTES, checkAmount, checkMinutes, checkRecipient } from "../lib/escrow";
import { shortId, usd } from "../lib/format";
import { MAX_WHAT, checkWhat, fits, requestHash, wanted } from "../lib/request";
import { hhmm } from "../lib/format";
import type { State } from "../store";
import { ASKABLE, stationName } from "../lib/stations";
import { PRACTICE_VENUE } from "../config";
import * as wallet from "../wallet";
import { act } from "./accountbar";
import { html, patch, type Html } from "./dom";
import { ATTRIBUTION, NOTICE, trainNames, type View } from "./parts";
import { payableRows } from "./pay";

/** What a new account here is given, so the most a visitor can leave. */
const TEST_MONEY = 5_000_000n;

const form = { what: "Table for two", to: "", amount: "0.20", minutes: String(DEFAULT_MINUTES), at: "", by: "", on: "" };
type Field = keyof typeof form;

function mine(): Html {
  const acct = wallet.get();
  if (acct?.status === "ready") return html`Your account is <code>${shortId(acct.address)}</code>. Paste another address if you want it paid elsewhere.`;
  return html`The deposit goes here if they arrive. No account yet? <button class="btn btn--small" type="button" data-act="practice">Use the practice venue</button> <button class="btn btn--small" type="button" data-act="${wallet.passkeysOffered() ? "signin" : "test"}">${wallet.passkeysOffered() ? "Make one with a passkey" : "Use a test account"}</button>`;
}

export function mountAsk(main: HTMLElement): View {
  document.title = "Ask for a deposit: Late Train";
  main.innerHTML = html`
    <nav class="crumbs" aria-label="Breadcrumb"><a href="#/">Board</a> <span aria-hidden="true">/</span> <a href="#/pay">Pay on arrival</a> <span aria-hidden="true">/</span> <span aria-current="page">Ask for a deposit</span></nav>
    <div class="split">
      <section class="panel" aria-labelledby="ask-title">
        <header class="panel__head"><h1 id="ask-title" tabindex="-1">Ask for a deposit</h1></header>
        <div class="panel__body">
          <p class="pay__lead">Make a link and send it to someone coming by train.</p>
          <form class="pay" data-ask novalidate>
            <div class="field pay__wide"><label for="ask-what">What it is for</label><input id="ask-what" name="what" autocomplete="off" maxlength="${MAX_WHAT}" aria-describedby="ask-what-note"><small id="ask-what-note" data-note-for="what"></small></div>
            <div class="field pay__wide"><label for="ask-to">Where it goes, a Stellar address</label><input id="ask-to" name="to" autocomplete="off" spellcheck="false" placeholder="G… or C…" aria-describedby="ask-to-note"><small id="ask-to-note" data-note-for="to"></small><small data-region="mine"></small></div>
            <div class="field"><label for="ask-amount">Deposit, test dollars</label><input id="ask-amount" name="amount" inputmode="decimal" autocomplete="off" aria-describedby="ask-amount-note"><small id="ask-amount-note" data-note-for="amount"></small></div>
            <div class="field"><label for="ask-minutes">How late still counts, minutes</label><input id="ask-minutes" name="minutes" inputmode="numeric" autocomplete="off" aria-describedby="ask-minutes-note"><small id="ask-minutes-note" data-note-for="minutes"></small></div>
            <div class="field"><label for="ask-at">Arriving at</label><select id="ask-at" name="at"><option value="">Any listed station</option>${ASKABLE.map((c) => html`<option value="${c}">${stationName(c)}</option>`)}</select><small>Only trains to here are offered.</small></div>
            <div class="field"><label for="ask-by">Due by, UK time</label><input id="ask-by" name="by" type="time"><small>Leave it empty for any time.</small></div>
            <div class="field"><label for="ask-on">Day of the booking</label><input id="ask-on" name="on" type="date"><small>Trains open for deposits from the day before, so send the link then.</small></div>
            <p class="terms pay__wide" data-terms aria-live="polite"></p>
            <p class="stake__note pay__wide" data-fits aria-live="polite"></p>
            <button class="btn btn--primary pay__go" type="submit" data-go>Copy the link</button>
            <p class="stake__note pay__wide" data-result role="status"></p>
          </form>
        </div>
      </section>
      <aside class="panel" aria-labelledby="ask-how">
        <header class="panel__head"><h2 id="ask-how">What happens next</h2></header>
        <div class="panel__body">
          <ul class="uses">
            <li><b>They pick a train</b> that fits what you asked for, and leave the deposit.</li>
            <li><b>They send you the deposit's page.</b> Check the train, the amount and how late counts. It sets them against what you asked for, and warns you if the deposit was left after the train closed.</li>
            <li><b>The train gets in on time:</b> the deposit is yours. If they turn up, take it off their bill.</li>
            <li><b>The train is late or cancelled:</b> it goes back to them.</li>
          </ul>
          <p>All of them are on <a href="#/deposits">your deposits</a>. See <a href="#/deposits?to=${PRACTICE_VENUE}">the practice venue's</a>.</p>
          <p class="quiet">The link holds what you typed and nothing else, and it is not stored anywhere. The contract checks the train, not the person. Someone who misses an on-time train has lost the deposit, as with any no-show.</p>
        </div>
      </aside>
    </div>
    <div class="plain"><p>${ATTRIBUTION}</p><p><strong>${NOTICE}</strong></p></div>`.value;

  const f = main.querySelector<HTMLFormElement>("[data-ask]")!;
  const input = (name: Field) => f.querySelector<HTMLInputElement>(`[name=${name}]`)!;
  const terms = f.querySelector<HTMLElement>("[data-terms]")!;
  const out = f.querySelector<HTMLElement>("[data-result]")!;
  const fitting = f.querySelector<HTMLElement>("[data-fits]")!;
  const touched = new Set<Field>();
  let s0: State | undefined;
  for (const k of Object.keys(form) as Field[]) input(k).value = form[k];

  /** How many open trains someone could answer with now, so the link is not sent into nothing. */
  function fitWords(limits: { at?: string; by?: string; on?: string }): string {
    if (!s0?.loaded) return "";
    const now = Math.floor(Date.now() / 1000);
    const rows = payableRows(s0, now).filter((r) => fits(limits, { toCrs: r.train.toCrs, dueAt: r.dueAt }, now));
    const next = rows[0];
    if (!next) return `No open train fits this yet${form.on ? ". They are listed from the day before" : ". Not every train is listed, so allow another station or a later time, or send it nearer the day"}.`;
    return `${rows.length} open ${rows.length === 1 ? "train fits" : "trains fit"} this now. The next is the ${hhmm(next.dueAt)} to ${trainNames(next.train).to}.`;
  }

  function sync(): string | undefined {
    const what = checkWhat(form.what);
    const to = checkRecipient(form.to);
    const amount = checkAmount(form.amount);
    const minutes = checkMinutes(form.minutes);
    const checks = { what, to, amount, minutes };
    const hints: Record<keyof typeof checks, string> = { what: "They see this on the page.", to: form.to === PRACTICE_VENUE ? "A test account of mine, for trying this out." : "", amount: amount.ok && amount.value > TEST_MONEY ? `Test accounts here hold ${usd(TEST_MONEY)}, so ask for that or less if you want it answered.` : "Testnet money, worth nothing.", minutes: `Any later and it goes back. Up to ${MAX_MINUTES}.` };
    for (const k of Object.keys(checks) as (keyof typeof checks)[]) {
      const c = checks[k];
      const show = touched.has(k) && !c.ok;
      input(k).setAttribute("aria-invalid", String(show));
      f.querySelector<HTMLElement>(`[data-note-for=${k}]`)!.textContent = show && !c.ok ? c.error : hints[k];
    }
    const limits = { ...(form.at ? { at: form.at } : {}), ...(form.by ? { by: form.by } : {}), ...(form.on ? { on: form.on } : {}) };
    fitting.textContent = fitWords(limits);
    if (!what.ok || !to.ok || !amount.ok || !minutes.ok) {
      terms.textContent = to.ok ? "Check what you typed above." : "Say who gets the deposit.";
      return undefined;
    }
    const train = wanted(limits) ? `the train they pick, ${wanted(limits)},` : "their train";
    terms.textContent = `${what.value}: ${usd(amount.value)} to ${to.value === PRACTICE_VENUE ? "the practice venue" : shortId(to.value)} if ${train} is no more than ${minutes.value} min late. Otherwise they get it back.`;
    return `${location.origin}${location.pathname}${requestHash({ what: what.value, to: to.value, amount: amount.value, minutes: minutes.value, ...limits })}`;
  }

  f.addEventListener("input", (e) => {
    const t = e.target as HTMLInputElement;
    form[t.name as Field] = t.value;
    out.textContent = "";
    sync();
  });
  f.addEventListener("focusout", (e) => {
    const t = e.target as HTMLInputElement;
    if (t.name in form && t.value !== "") touched.add(t.name as Field);
    sync();
  });
  f.addEventListener("click", (e) => {
    const name = (e.target as HTMLElement).closest<HTMLElement>("[data-act]")?.dataset.act;
    if (name === "practice") {
      input("to").value = form.to = PRACTICE_VENUE;
      out.textContent = "";
      sync();
    } else if (name) void act(name);
  });
  f.addEventListener("submit", async (e) => {
    e.preventDefault();
    for (const k of Object.keys(form) as Field[]) touched.add(k);
    const link = sync();
    if (!link) return f.querySelector<HTMLInputElement>("[aria-invalid=true]")?.focus();
    let copied = true;
    try {
      await navigator.clipboard.writeText(link);
    } catch {
      copied = false;
    }
    patch(out, html`${copied ? "Copied. " : ""}<a href="${link.slice(link.indexOf("#"))}" data-link>${copied ? "See what they will see" : "Open the link"}</a>`);
  });

  return {
    update(s) {
      s0 = s;
      const acct = wallet.get();
      if (form.to === "" && acct?.status === "ready") input("to").value = form.to = acct.address;
      patch(main.querySelector("[data-region=mine]")!, mine());
      sync();
    },
  };
}
