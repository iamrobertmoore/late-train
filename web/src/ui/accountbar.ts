/** The account cell at the right of the top bar: the throwaway testnet account, or the button that makes one. */
import { expert } from "../config";
import { shortId, usd } from "../lib/format";
import * as account from "../account";
import { html, patch } from "./dom";

const FAUCET = "https://faucet.circle.com";

function markup() {
  const a = account.get();
  if (!a) {
    return html`<dl><div><dt>Network</dt><dd>Stellar testnet</dd></div></dl>
      <button class="btn btn--small" type="button" data-act="create">Use a test account</button>`;
  }
  const who = html`<div><dt>Throwaway test account</dt><dd><a href="${expert.account(a.publicKey)}" target="_blank" rel="noopener">${shortId(a.publicKey)}</a></dd></div>`;
  if (a.status === "creating") return html`<dl>${who}<div><dt>Setting up</dt><dd aria-live="polite">${a.note ?? ""}</dd></div></dl>`;
  if (a.status === "ready") {
    return html`<dl>${who}<div><dt>Balance</dt><dd>${usd(a.usdc ?? 0n)} USDC</dd></div><div><dt>Network fees</dt><dd>Test XLM</dd></div></dl>
      <button class="btn btn--small btn--quiet" type="button" data-act="forget">Forget</button>`;
  }
  return html`<dl>${who}<div><dt>Balance</dt><dd>${a.usdc === undefined ? "No USDC" : `${usd(a.usdc)} USDC`}</dd></div></dl>
    <details class="acct-help"><summary>Needs testnet USDC</summary><div>
      <p>${a.note ?? ""}</p>
      <p>Copy the address, then ask <a href="${FAUCET}" target="_blank" rel="noopener">Circle's faucet</a> for Stellar testnet USDC.</p>
      <p class="acct-help__row"><button class="btn btn--small" type="button" data-act="copy">Copy address</button><button class="btn btn--small" type="button" data-act="create">Try again</button><button class="btn btn--small btn--quiet" type="button" data-act="forget">Forget</button></p>
    </div></details>`;
}

export function mountAccountBar(el: HTMLElement): void {
  const render = () => patch(el, markup());
  account.subscribe(render);
  render();
  el.addEventListener("click", async (e) => {
    const act = (e.target as HTMLElement).closest<HTMLElement>("[data-act]")?.dataset.act;
    if (act === "create") await account.create();
    if (act === "forget" && confirm("Forget this test account? Its testnet funds stay on testnet and this page loses the key.")) account.forget();
    if (act === "copy") {
      const a = account.get();
      if (a) await navigator.clipboard.writeText(a.publicKey).catch(() => undefined);
    }
  });
  void account.reload();
}
