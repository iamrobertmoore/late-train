/**
 * The account cell at the right of the top bar. Signed out it offers a passkey first (where passkeys
 * work) and the throwaway test account second; signed in it shows the account, its USDC and who pays fees.
 */
import { expert } from "../config";
import { shortId, usd } from "../lib/format";
import * as wallet from "../wallet";
import { html, patch, type Html } from "./dom";

const FAUCET = "https://faucet.circle.com";

function addressLink(w: wallet.Wallet): Html {
  if (!w.address) return html`Not made yet`;
  const href = w.kind === "passkey" ? expert.contract(w.address) : expert.account(w.address);
  return html`<a href="${href}" target="_blank" rel="noopener" data-address="${w.address}">${shortId(w.address)}</a>`;
}

function lastTx(w: wallet.Wallet): Html {
  if (!w.lastTx) return html``;
  return html`<div class="acct-last"><dt>${w.lastTx.label}</dt><dd><a href="${expert.tx(w.lastTx.hash)}" target="_blank" rel="noopener" data-last-tx="${w.lastTx.hash}">tx ${shortId(w.lastTx.hash)}</a></dd></div>`;
}

function signedOut(): Html {
  if (!wallet.passkeysOffered()) {
    return html`<dl><div><dt>Network</dt><dd>Stellar testnet</dd></div></dl>
      <button class="btn btn--small" type="button" data-act="test">Use a test account</button>`;
  }
  return html`<dl><div><dt>Network</dt><dd>Stellar testnet</dd></div></dl>
    <button class="btn btn--small btn--primary" type="button" data-act="signin">Sign in with a passkey</button>
    <details class="acct-help"><summary>Other ways</summary><div>
      <p>Face ID, a fingerprint or your device PIN signs you in and approves each deposit. Late Train pays the network fees.</p>
      <p class="acct-help__row"><button class="btn btn--small" type="button" data-act="find">Find my passkey</button><button class="btn btn--small" type="button" data-act="new">Make a new one</button></p>
      <p>Or use a throwaway test account kept in this browser. Both come with $0.50 of test money.</p>
      <p class="acct-help__row"><button class="btn btn--small" type="button" data-act="test">Use a test account</button></p>
    </div></details>`;
}

function markup(): Html {
  const w = wallet.get();
  if (!w) return signedOut();
  const isPasskey = w.kind === "passkey";
  const who = html`<div><dt>${isPasskey ? "Passkey account" : "Throwaway test account"}</dt><dd>${addressLink(w)}</dd></div>`;

  if (w.status === "error" && isPasskey && !w.address) {
    return html`<dl><div><dt>Network</dt><dd>Stellar testnet</dd></div></dl>
      <details class="acct-help" open><summary>The passkey did not finish</summary><div role="alert">
        <p>${w.note ?? ""}</p>
        <p class="acct-help__row"><button class="btn btn--small btn--primary" type="button" data-act="signin">Try again</button><button class="btn btn--small" type="button" data-act="test">Use a test account</button><button class="btn btn--small btn--quiet" type="button" data-act="dismiss">Close</button></p>
      </div></details>`;
  }
  if (w.status === "working") return html`<dl>${who}<div><dt>${w.step === undefined ? "Setting up" : `Setting up, step ${w.step} of ${wallet.SETUP_STEPS}`}</dt><dd aria-live="polite" data-setup>${w.note ?? ""}</dd></div>${lastTx(w)}</dl>`;
  if (w.status === "ready") {
    return html`<dl>${who}<div><dt>Balance</dt><dd data-balance>${usd(w.usdc ?? 0n)} USDC</dd></div><div class="acct-fees"><dt>Network fees</dt><dd>${isPasskey ? "Paid by Late Train" : "Test XLM"}</dd></div>${lastTx(w)}</dl>
      <button class="btn btn--small btn--quiet" type="button" data-act="signout">${isPasskey ? "Sign out" : "Forget"}</button>`;
  }
  if (w.status === "changed") {
    return html`<dl>${who}</dl>
    <details class="acct-help" open><summary>Account changed</summary><div role="alert">
      <p>${w.note ?? ""}</p>
      <p class="acct-help__row"><button class="btn btn--small btn--primary" type="button" data-act="finish">${wallet.setupLabel(w)}</button><button class="btn btn--small btn--quiet" type="button" data-act="signout">Forget it</button></p>
    </div></details>`;
  }
  return html`<dl>${who}<div><dt>Balance</dt><dd>${w.usdc === undefined ? "No USDC" : `${usd(w.usdc)} USDC`}</dd></div></dl>
    <details class="acct-help"><summary>Needs test money</summary><div>
      <p>${w.note ?? ""}</p>
      <p class="acct-help__row"><button class="btn btn--small btn--primary" type="button" data-act="finish">Try again</button><button class="btn btn--small" type="button" data-act="copy">Copy address</button><a href="${FAUCET}" target="_blank" rel="noopener">Circle's faucet</a><button class="btn btn--small btn--quiet" type="button" data-act="signout">${isPasskey ? "Sign out" : "Forget"}</button></p>
    </div></details>`;
}

/** Runs a sign-in or account action from any screen's button. */
export async function act(name: string | undefined): Promise<void> {
  if (name === "signin") await wallet.signIn();
  if (name === "find") await wallet.findPasskey();
  if (name === "new") await wallet.createPasskey();
  if (name === "test") await wallet.useTestAccount();
  if (name === "finish") await wallet.finishSetup();
  if (name === "dismiss") wallet.dismiss();
  if (name === "signout") {
    const w = wallet.get();
    const ok = w?.kind === "passkey" || confirm("Forget this test account? Its testnet funds stay on testnet and this page loses the key.");
    if (ok) await wallet.signOut();
  }
  if (name === "copy") {
    const w = wallet.get();
    if (w?.address) await navigator.clipboard.writeText(w.address).catch(() => undefined);
  }
}

export function mountAccountBar(el: HTMLElement): void {
  const render = () => patch(el, markup());
  wallet.subscribe(render);
  render();
  el.addEventListener("click", (e) => {
    const name = (e.target as HTMLElement).closest<HTMLElement>("[data-act]")?.dataset.act;
    if (name) void act(name);
  });
  void wallet.restore();
}
