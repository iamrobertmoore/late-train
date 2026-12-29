/** Try to fool the oracle (#/fool): pick an attack, and testnet runs the live oracle's code on it. */
import { CONTRACTS } from "../config";
import { rehearse, type Rehearsal } from "../chain/rehearse";
import { ATTACKS, WHO, answerWords, checkNumber, ownAttack, saidWords, headline, type Attack } from "../lib/rehearse";
import type { State } from "../store";
import { html, patch, type Html } from "./dom";
import { ATTRIBUTION, NOTICE, contractLink, type View } from "./parts";

/** The oracle's settings, used until the store has read them from the contract. */
const DEFAULTS = { maxAge: 180, tolerance: 60 };

function answers(attack: Attack, r: Rehearsal, cfg: typeof DEFAULTS): Html {
  const v = headline(attack, r.outcome);
  return html`<table class="data oracle oracle--fool">
      <caption>${attack.name}</caption>
      <thead><tr><th scope="col">From</th><th scope="col">Read</th><th scope="col">Answer</th></tr></thead>
      <tbody>${attack.claims.map((c, i) => {
        const a = answerWords(r.answers[i] ?? "Failed", cfg);
        return html`<tr><td>${WHO[c.who]}</td><td>${saidWords(c)}</td><td class="${a.refused ? "bad" : "ok"}">${a.text}</td></tr>`;
      })}</tbody>
    </table>
    <div class="result ${v.fooled ? "result--warn" : ""}"><b>${v.title}</b><p>${v.text}</p></div>
    <p class="quiet">Answered by the oracle's code on testnet, as of ledger ${r.ledger}.</p>`;
}

export function mountFool(main: HTMLElement): View {
  document.title = "Try to fool the oracle: Late Train";
  const options = [...ATTACKS, ownAttack(20, 25, 10)];
  main.innerHTML = html`
    <nav class="crumbs" aria-label="Breadcrumb"><a href="#/">Board</a> <span aria-hidden="true">/</span> <span aria-current="page">Try to fool it</span></nav>
    <div class="split">
      <section class="panel" aria-labelledby="fool-title">
        <header class="panel__head"><h1 id="fool-title" tabindex="-1">Try to fool the oracle</h1><p>${contractLink(CONTRACTS.oracle)}</p></header>
        <div class="panel__body">
          <p class="pay__lead">Try to make the oracle give the wrong arrival time, and get money you shouldn't.</p>
          <form class="pay" data-fool novalidate>
            <fieldset class="pick pick--plain">
              <legend>Your attack</legend>
              <div class="pick__rows">${options.map(
                (a, i) => html`<input type="radio" name="attack" id="attack-${a.id}" value="${a.id}" ${i === 0 ? "checked" : ""}>
                <label for="attack-${a.id}"><span>${a.name}<small>${a.plan}</small></span></label>`,
              )}</div>
            </fieldset>
            <div class="pay__wide fool__own" data-own hidden>
              <div class="field"><label for="own-a">Reporter A, minutes late</label><input id="own-a" name="a" inputmode="decimal" autocomplete="off" value="20"></div>
              <div class="field"><label for="own-b">Reporter B, minutes late</label><input id="own-b" name="b" inputmode="decimal" autocomplete="off" value="25"></div>
              <div class="field"><label for="own-age">Read how long ago, seconds</label><input id="own-age" name="age" inputmode="numeric" autocomplete="off" value="10"></div>
            </div>
            <button class="btn btn--primary pay__go" type="submit" data-go>Send it to the oracle</button>
            <p class="stake__note pay__wide" data-note role="status"></p>
          </form>
        </div>
      </section>
      <aside class="panel" aria-labelledby="fool-out">
        <header class="panel__head"><h2 id="fool-out">The answer</h2><p>Live on testnet</p></header>
        <div class="panel__body" data-region="out" aria-live="polite"><p>Pick an attack and send it.</p></div>
        <div class="panel__body">
          <p class="quiet">No wallet needed, and nothing is stored. Testnet runs the oracle's own code and settings on a made-up train, returns the answer and forgets it. Signatures are not checked in this test, as if you had stolen the reporters' keys. On a real train you would need them.</p>
          <dl class="facts">
            <div><dt>Oracle</dt><dd>${contractLink(CONTRACTS.oracle)}</dd></div>
            <div><dt>Test contract</dt><dd>${contractLink(CONTRACTS.rehearsal)}</dd></div>
          </dl>
        </div>
      </aside>
    </div>
    <div class="plain"><p>${ATTRIBUTION}</p><p><strong>${NOTICE}</strong></p></div>`.value;

  const form = main.querySelector<HTMLFormElement>("[data-fool]")!;
  const own = form.querySelector<HTMLElement>("[data-own]")!;
  const go = form.querySelector<HTMLButtonElement>("[data-go]")!;
  const note = form.querySelector<HTMLElement>("[data-note]")!;
  const out = main.querySelector<HTMLElement>("[data-region=out]")!;
  let cfg = DEFAULTS;

  const input = (name: string) => form.querySelector<HTMLInputElement>(`[name=${name}]`)!;
  function chosen(): Attack | undefined {
    const id = form.querySelector<HTMLInputElement>("[name=attack]:checked")!.value;
    if (id !== "own") return ATTACKS.find((a) => a.id === id);
    const read = (name: string, min: number, max: number, whole: boolean) => {
      const n = checkNumber(input(name).value, min, max, whole);
      input(name).setAttribute("aria-invalid", String(n === undefined));
      return n;
    };
    const a = read("a", -60, 600, false);
    const b = read("b", -60, 600, false);
    const age = read("age", -3600, 3600, true);
    return a === undefined || b === undefined || age === undefined ? undefined : ownAttack(a, b, age);
  }

  form.addEventListener("change", (e) => {
    if ((e.target as HTMLInputElement).name === "attack") own.hidden = (e.target as HTMLInputElement).value !== "own";
  });
  form.addEventListener("submit", async (e) => {
    e.preventDefault();
    const attack = chosen();
    if (!attack) {
      note.textContent = "Minutes late can be -60 to 600, and the read up to an hour old. A minus number of seconds is in the future.";
      form.querySelector<HTMLInputElement>("[aria-invalid=true]")?.focus();
      return;
    }
    go.disabled = true;
    go.setAttribute("aria-busy", "true");
    note.textContent = "Testnet is running the oracle on it…";
    try {
      const r = await rehearse(attack);
      patch(out, answers(attack, r, cfg));
      note.textContent = "";
      // On one column the answer is below the form, out of sight.
      if (matchMedia("(max-width: 60rem)").matches) out.closest(".panel")!.scrollIntoView({ block: "start" });
    } catch {
      note.textContent = "Testnet did not answer. Try again in a moment.";
    } finally {
      go.disabled = false;
      go.removeAttribute("aria-busy");
    }
  });

  return {
    update(s: State) {
      if (s.oracleCfg) cfg = s.oracleCfg;
    },
  };
}
