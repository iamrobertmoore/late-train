/** Small pieces shared by the screens. */
import { expert } from "../config";
import { dayLabel, fromLondon, hhmmss, shortId } from "../lib/format";
import type { Train } from "../lib/label";
import type { State } from "../store";
import { html, type Html } from "./dom";

export interface View {
  update(s: State): void;
  destroy?(): void;
}

export function txLink(hash: string | undefined, text?: string): Html {
  if (!hash) return html``;
  return html`<a class="tx" href="${expert.tx(hash)}" target="_blank" rel="noopener">${text ?? `tx ${shortId(hash)}`}</a>`;
}

export function contractLink(id: string): Html {
  return html`<a class="tx" href="${expert.contract(id)}" target="_blank" rel="noopener">${shortId(id, 4, 5)}</a>`;
}

export function accountLink(id: string): Html {
  return html`<a class="tx" href="${expert.account(id)}" target="_blank" rel="noopener">${shortId(id)}</a>`;
}

/** "Brighton" and "London Victoria", or what a check market says it is. */
export function trainNames(t: Train): { to: string; from: string } {
  if (t.check) return { to: "Check market", from: "Not a real train" };
  return { to: t.to ?? t.text, from: t.from ?? "" };
}

/** The line under the page heading: when testnet was last read, or what went wrong. */
export function syncLine(s: State): Html {
  if (s.error && !s.loaded) return html`<span class="sync__err">Testnet did not answer. Trying again every 10 s.</span>`;
  if (!s.loaded || !s.updatedAt) return html`Reading the market contract on testnet…`;
  if (s.error) return html`<span class="sync__err">Last read ${hhmmss(s.updatedAt)}. Testnet did not answer since; trying again.</span>`;
  return html`Read from testnet at ${hhmmss(s.updatedAt)}. Updates every 10 s.`;
}

/** The slot for a replayed train. Shown only when a replay is on the board. */
export function replayBar(train: Train | undefined): Html {
  if (!train?.replay) return html``;
  const recorded = train.date
    ? dayLabel(fromLondon(...(train.date.split("-").map(Number) as [number, number, number]), 12, 0)) + ` ${train.date.slice(0, 4)}`
    : "an earlier day";
  return html`<div class="replay" role="note"><b>Replay</b><p><strong>Replay of a real train recorded on ${recorded}.</strong> It runs end to end on testnet exactly as it arrived. It is not live.</p></div>`;
}

export const ATTRIBUTION = html`Powered by <a href="https://www.nationalrail.co.uk" target="_blank" rel="noopener">National Rail Enquiries</a>. Contains public sector information licensed under the <a href="https://www.nationalarchives.gov.uk/doc/open-government-licence/version/3/" target="_blank" rel="noopener">Open Government Licence v3.0</a>. Unofficial demo, not endorsed by National Rail or Network Rail.`;
export const NOTICE = "Testnet demonstration. Not a regulated product or a financial service.";
