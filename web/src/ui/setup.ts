/** How far along making an account is, shown where the button that started it was. */
import * as wallet from "../wallet";
import { html, type Html } from "./dom";

/** One block per step: filled when it is done, half lit while it runs. */
export function setupProgress(acct: wallet.Wallet, cls: string): Html {
  const note = acct.note ?? "Setting up…";
  if (acct.step === undefined) return html`<button class="btn btn--primary ${cls}" type="button" disabled aria-busy="true">Setting up…</button><p class="stake__note pay__wide" role="status">${note}</p>`;
  const words = `Step ${acct.step} of ${wallet.SETUP_STEPS}`;
  const steps = Array.from({ length: wallet.SETUP_STEPS }, (_, i) => i + 1);
  return html`<div class="setup ${cls}" data-progress="${acct.step}">
    <div class="setup__bar" role="progressbar" aria-label="Setting up your account" aria-valuemin="0" aria-valuemax="${wallet.SETUP_STEPS}" aria-valuenow="${acct.step - 1}" aria-valuetext="${words}">${steps.map((n) => html`<i class="${n < acct.step! ? "is-done" : n === acct.step ? "is-now" : ""}"></i>`)}</div>
    <p role="status"><b>${words}.</b> ${note}</p>
    <p class="quiet">Usually about 15 seconds in all. You can fill in the rest while you wait.</p>
  </div>`;
}
