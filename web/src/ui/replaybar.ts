/** The label and controls every replayed screen carries. Pure markup, so tests can check the label is always there. */
import { hhmmss } from "../lib/format";
import { SPEEDS, type Clock } from "../replay/timeline";
import type { ReplayData } from "../replay/types";
import { html, type Html } from "./dom";

export interface BarOptions {
  /** The board fell back to the replay: no live train is listed, or testnet cannot be read. */
  auto?: "empty" | "down";
  /** Live markets open right now, when the replay was asked for directly. */
  liveOpen?: number;
}

function minutesLeft(data: Pick<ReplayData, "end">, c: Clock): string {
  const wall = Math.ceil((data.end - c.t) / c.speed);
  if (wall <= 0) return "Finished";
  return wall < 60 ? `${wall} s to go at ${c.speed}×` : `${Math.ceil(wall / 60)} min to go at ${c.speed}×`;
}

export function replayLabel(data: Pick<ReplayData, "title">): string {
  return data.title;
}

function toggleText(data: Pick<ReplayData, "end">, c: Clock): string {
  return c.t >= data.end ? "Play again" : c.paused ? "Play" : "Pause";
}

/**
 * Draws the panel into `el`, then on each tick changes only the time, the toggle's words and the pressed speed,
 * so a button is never replaced under a pointer or keyboard focus.
 */
export function syncPanel(el: HTMLElement, data: Pick<ReplayData, "title" | "start" | "end">, c: Clock, opts: BarOptions = {}): void {
  const key = `${opts.auto ?? ""}|${opts.liveOpen ?? 0}`;
  if (el.dataset.panel !== key || !el.querySelector("[data-replay-time]")) {
    el.innerHTML = replayPanel(data, c, opts).value;
    el.dataset.panel = key;
    delete el.dataset.html;
    return;
  }
  const set = (sel: string, text: string) => {
    const n = el.querySelector(sel);
    if (n && n.textContent !== text) n.textContent = text;
  };
  set("[data-replay-time]", hhmmss(c.t));
  set("[data-replay-left]", minutesLeft(data, c));
  set("[data-replay=toggle]", toggleText(data, c));
  for (const b of el.querySelectorAll<HTMLElement>("[data-replay=speed]")) b.setAttribute("aria-pressed", String(Number(b.dataset.speed) === c.speed));
}

export function replayPanel(data: Pick<ReplayData, "title" | "start" | "end">, c: Clock, opts: BarOptions = {}): Html {
  const toggle = toggleText(data, c);
  const lead =
    opts.auto === "down"
      ? "Testnet cannot be read right now, so the board plays back an evening of real trains. "
      : opts.auto
        ? "No live train is listed right now, so the board plays back an evening of real ones. "
        : "";
  const live =
    opts.liveOpen && opts.liveOpen > 0
      ? html`<a class="replay__live" href="#/">Live now: ${opts.liveOpen} ${opts.liveOpen === 1 ? "train" : "trains"}</a>`
      : opts.auto
        ? ""
        : html`<a class="replay__live" href="#/">Live board</a>`;
  return html`<section class="replay" aria-label="Replay">
    <b>Replay</b>
    <div class="replay__body">
      <p><strong>${replayLabel(data)}.</strong> ${lead}Every listing, read and settlement happened on testnet that evening. Nothing here is live, and nothing can be backed.</p>
      <div class="replay__ctl" role="group" aria-label="Replay controls">
        <button class="btn btn--small" type="button" data-replay="toggle">${toggle}</button>
        <span class="replay__speeds">${SPEEDS.map(
          (s) => html`<button class="btn btn--small btn--quiet" type="button" data-replay="speed" data-speed="${s}" aria-pressed="${String(c.speed === s)}">${s}×</button>`,
        )}</span>
        <span class="replay__time"><span class="visually-hidden">Recorded time </span><span data-replay-time>${hhmmss(c.t)}</span><small data-replay-left>${minutesLeft(data, c)}</small></span>
        ${live}
      </div>
    </div>
  </section>`;
}

/** The control for the live board: always there, so a replay is one click away. */
export function replayLink(data: Pick<ReplayData, "recordedOn">): Html {
  const [, m, d] = data.recordedOn.split("-").map(Number) as [number, number, number];
  const month = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"][m - 1];
  return html`<a class="replay-link" href="#/replay">Watch a replay of ${d} ${month}</a>`;
}
