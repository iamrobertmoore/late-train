/**
 * The home screen: one arrivals board, a deposit to leave on every open row, settled rows written in.
 * With no live train listed (or on Christmas Day, or at #/replay) the same board plays back a recorded
 * evening, labelled as a replay on every frame, with the clock on the recorded time and no price to press.
 */
import { dayLabel, delay, hhmm, hhmmss, londonDate, priceColumn, shortId } from "../lib/format";
import { boardRows, nextListingHint, splitOpen, toRow, type Row } from "../lib/model";
import * as player from "../replay/player";
import { snapshotAt, type WatchedRow } from "../replay/timeline";
import type { State } from "../store";
import { html, patch, patchKeyed, type Html } from "./dom";
import { ATTRIBUTION, NOTICE, replayBar, syncLine, trainNames, txLink, type View } from "./parts";
import { replayLink, syncPanel } from "./replaybar";
import { cachedRecord, loadRecord } from "../chain/record";
import { recordLine } from "./record";

/** How many settled rows stay on the board above the open ones. */
const SETTLED_ON_BOARD = 3;
const COLS = 6;
const REPLAY = player.REPLAY;

function lateWords(rows: Row[]): string {
  const secs = rows[0] ? rows[0].lateFrom - rows[0].dueAt : 300;
  return secs % 60 === 0 ? `${secs / 60} minutes` : `${secs} seconds`;
}

/** A replayed row's price. The live board has none: it takes deposits, and a train's own page has the prices. */
function priceCell(r: Row, side: "late" | "ontime"): Html {
  const bps = side === "late" ? r.priceLate : r.priceOn;
  const words = side === "late" ? "late" : "on time";
  if (r.state !== "open") return html`<td class="price"><span class="price-off">Closed</span></td>`;
  return html`<td class="price"><span class="price-rec${side === "late" ? " price-rec--late" : ""}" aria-label="Backing ${words} was priced ${priceColumn(bps)} per $1 paid out. Replay: it cannot be backed.">${priceColumn(bps)}</span></td>`;
}

/** What a visitor can do with a live row: leave a deposit on it. */
function depositCell(r: Row, names: { to: string }): Html {
  if (r.state !== "open") return html`<td class="price" colspan="2"><span class="price-off">Closed</span></td>`;
  if (r.train.check || r.train.replay) return html`<td class="price" colspan="2"><a class="dep-btn dep-btn--plain" href="#/market/${r.id}">Open</a></td>`;
  return html`<td class="price" colspan="2"><a class="dep-btn" href="#/pay?market=${r.id}" aria-label="Leave a deposit on the ${hhmm(r.dueAt)} to ${names.to}">Leave a deposit</a></td>`;
}

/** The board's headings: one deposit column live, the two recorded prices in the replay. */
function headings(replay: boolean): Html {
  return html`<tr>
            <th scope="col">Due</th>
            <th scope="col">Arriving at</th>
            <th scope="col" class="from">From</th>
            <th scope="col" class="exp">Arrival</th>
            ${replay ? html`<th scope="col" class="price">Back late</th><th scope="col" class="price">Back on time</th>` : html`<th scope="col" class="price" colspan="2">Result</th>`}
          </tr>`;
}

function tags(r: Row, replay: boolean): Html {
  return html`${r.train.replay && !replay ? html` <span class="tag">Replay</span>` : ""}`;
}

function rowMarkup(r: Row, writeIn: boolean, replay = false): Html {
  const names = trainNames(r.train);
  const href = replay ? `#/replay/market/${r.id}` : `#/market/${r.id}`;
  const head = html`
    <td class="due">${hhmm(r.dueAt)}</td>
    <td class="to"><a href="${href}">${names.to}</a>${tags(r, replay)}<span class="to__sub" aria-hidden="true"><span class="to__from">${names.from}</span><span class="to__exp exp--${r.expected.tone}">${r.expected.text}</span></span></td>
    <td class="from">${names.from}${r.train.headcode ? html` <span class="hc">${r.train.headcode}</span>` : ""}</td>
    <td class="exp exp--${r.expected.tone}">${r.expected.text}</td>`;
  if (r.result) {
    const cls = r.state === "late" ? "paid" : r.state === "void" ? "void" : "ontime";
    return html`<tr class="row ${cls}" data-id="${r.id}" data-href="${href}">${head}<td class="price" colspan="2"><div class="paid__line${writeIn ? " write-in" : ""}"><b>${r.result.text}</b><span data-tx></span></div></td></tr>`;
  }
  if (r.state === "closed" && r.refusals > 0) {
    return html`<tr class="row" data-id="${r.id}" data-href="${href}" data-state="${r.state}">${head}<td class="price" colspan="2"><span class="price-held">Held: reads refused</span></td></tr>`;
  }
  return html`<tr class="row" data-id="${r.id}" data-href="${href}" data-state="${r.state}">${head}${replay ? html`${priceCell(r, "late")}${priceCell(r, "ontime")}` : depositCell(r, names)}</tr>`;
}

/** A train read minute by minute from two sources on the recorded day. Nothing was listed for it. */
function watchedMarkup(w: WatchedRow): Html {
  const t = w.watched;
  const cell = w.arrived
    ? html`<div class="paid__line"><b>${w.lateBy !== undefined ? delay(w.lateBy).replace(/^./, (c) => c.toUpperCase()) : "Arrived"}</b><small>Watched, not listed</small></div>`
    : html`<span class="price-off">Watched, not listed</span>`;
  return html`<tr class="row row--watched${w.arrived ? " ontime" : ""}">
    <td class="due">${hhmm(t.sta)}</td>
    <td class="to">${t.to}<span class="to__sub" aria-hidden="true"><span class="to__from">${t.from}</span><span class="to__exp exp--${w.expected.tone}">${w.expected.text}</span></span></td>
    <td class="from">${t.from} <span class="hc">${t.headcode}</span></td>
    <td class="exp exp--${w.expected.tone}">${w.expected.text}</td>
    <td class="price" colspan="2">${cell}</td>
  </tr>`;
}

function skeletonRows(): { key: string; markup: Html }[] {
  return [0, 1, 2, 3].map((i) => ({
    key: `sk${i}`,
    markup: html`<tr class="row row--skeleton" aria-hidden="true"><td class="due"><span class="sk sk--s"></span></td><td class="to"><span class="sk"></span></td><td class="from"><span class="sk"></span></td><td class="exp"><span class="sk sk--s"></span></td><td class="price" colspan="2"><span class="sk sk--btn"></span></td></tr>`,
  }));
}

/** The board falls back to the replay when nothing live can be shown, and always on Christmas Day. Live markets win. */
export function wantsReplay(s: Pick<State, "loaded" | "error">, liveOpen: number, now: number): boolean {
  if (liveOpen > 0) return false;
  const d = londonDate(now);
  const christmas = d.m === 12 && d.d === 25;
  return s.loaded || christmas || s.error !== undefined;
}

export function mountBoard(main: HTMLElement, opts: { replay?: boolean } = {}): View {
  main.innerHTML = html`
    <div class="head">
      <div>
        <h1 class="h1--wide" tabindex="-1">A deposit that comes back if your train is late</h1>
        <p>For a table, a tour or a room at the other end of the line.</p>
        <p class="head__go"><a class="btn btn--primary" href="#/pay">Leave a deposit</a><a class="btn btn--plain" href="#/ask">Ask for one</a></p>
      </div>
      <div class="head__side">
        <p class="sync" data-region="sync" aria-live="polite"></p>
        <p class="head__replay" data-region="replay-link"></p>
      </div>
    </div>
    <ul class="outcomes">
      <li><b>In on time</b> The venue gets it, to take off your bill when you turn up.</li>
      <li><b>Late or cancelled</b> It comes back to you. A cancelled train can take six hours.</li>
      <li><b>Who decides</b> A Stellar contract, once two separate readings of the arrival time agree.</li>
    </ul>
    <div data-region="replay"></div>
    <div data-region="record"></div>
    <section class="board" aria-label="Arrivals board">
      <table>
        <thead data-region="headings">${headings(false)}</thead>
        <tbody data-rows></tbody>
        <tfoot>
          <tr><td colspan="${COLS}"><div class="board__foot">
            <small data-region="rule">Open a train to see its prices and back it late or on time.</small>
            <span class="clock" data-clock aria-label="UK time">${hhmmss(Date.now() / 1000)}</span>
            <small>${ATTRIBUTION}</small>
          </div></td></tr>
        </tfoot>
      </table>
    </section>
    <div class="plain">
      <p data-region="plain">An arrival counts only when two reporters read it separately, at the time, and agree. <a href="#/pool">See the pool</a></p>
      <p><strong>${NOTICE}</strong></p>
    </div>`.value;

  const body = main.querySelector<HTMLElement>("[data-rows]")!;
  const clock = main.querySelector<HTMLElement>("[data-clock]")!;
  const region = (name: string) => main.querySelector<HTMLElement>(`[data-region=${name}]`)!;
  let replaying = false;
  let last: State | undefined;
  const tick = setInterval(() => {
    if (!replaying) clock.textContent = hhmmss(Date.now() / 1000);
  }, 1000);

  // A row writes in once: the newest result when the board first loads, and any row that settles while it is on screen.
  // The class stays on for a few seconds so a re-render (a tx link arriving) never cuts the line short.
  // The live board and the replay keep their own memory, so switching between them never replays a write-in.
  const memory = () => ({ seen: new Map<number, boolean>(), writing: new Map<number, number>(), first: true });
  const live = memory();
  const recorded = memory();

  // The whole row opens the market, not only its name.
  body.addEventListener("click", (e) => {
    const t = e.target as HTMLElement;
    if (t.closest("a, button")) return;
    const tr = t.closest<HTMLElement>("tr[data-href]");
    if (tr) location.hash = tr.dataset.href!;
  });

  main.addEventListener("click", (e) => {
    const b = (e.target as HTMLElement).closest<HTMLButtonElement>("[data-replay]");
    if (!b) return;
    if (b.dataset.replay === "toggle") (player.now().paused || player.ended() ? player.play : player.pause)();
    else if (b.dataset.replay === "speed") player.setSpeed(Number(b.dataset.speed));
  });

  function settledRows(mem: ReturnType<typeof memory>, rows: Row[], recent: Row[], newest: number | undefined, replay: boolean) {
    return recent.map((r) => {
      if (mem.seen.get(r.id) === false || (mem.first && r.id === newest)) mem.writing.set(r.id, Date.now() + 4000);
      const writeIn = (mem.writing.get(r.id) ?? 0) > Date.now();
      return { key: `${replay ? "r" : "m"}${r.id}`, markup: rowMarkup(r, writeIn, replay) };
    });
  }

  function remember(mem: ReturnType<typeof memory>, rows: Row[]) {
    for (const r of rows) mem.seen.set(r.id, r.result !== undefined);
    mem.first = false;
  }

  function renderLive(s: State, rows: Row[], open: Row[], settled: Row[]) {
    const now = Math.floor(Date.now() / 1000);
    const recent = settled.slice(0, SETTLED_ON_BOARD).reverse();
    const items = settledRows(live, rows, recent, settled[0]?.id, false);
    const { backable, later, waiting, stuck } = splitOpen(open, now);
    if (backable.length + later.length === 0) {
      items.push({
        key: "empty",
        markup: html`<tr class="row row--note"><td colspan="${COLS}"><b>No trains open right now.</b> ${nextListingHint(now)}</td></tr>`,
      });
    }
    for (const r of backable) items.push({ key: `m${r.id}`, markup: rowMarkup(r, false) });
    // A time alone would not say which day, so each later day has its own heading.
    const today = dayLabel(now);
    let heading = "";
    for (const r of later) {
      const day = dayLabel(r.dueAt);
      if (day !== heading) items.push({ key: `later ${day}`, markup: html`<tr class="row row--group"><th scope="rowgroup" colspan="${COLS}">${day === today ? "Due later" : day}</th></tr>` });
      heading = day;
      items.push({ key: `m${r.id}`, markup: rowMarkup(r, false) });
    }
    if (waiting.length > 0) items.push({ key: "waiting", markup: html`<tr class="row row--group"><th scope="rowgroup" colspan="${COLS}">Closed, waiting for the train</th></tr>` });
    for (const r of waiting) items.push({ key: `m${r.id}`, markup: rowMarkup(r, false) });
    if (stuck > 0) items.push({ key: "stuck", markup: html`<tr class="row row--note"><td colspan="${COLS}">${stuck} older ${stuck === 1 ? "train has" : "trains have"} no agreed answer yet. If none comes within six hours, the money goes back.</td></tr>` });
    patchKeyed(body, items);
    // Settlement links arrive from the event feed after the rows; filling them in place keeps the write-in running.
    for (const r of recent) {
      const hash = s.events.index.settled.get(r.id)?.hash;
      const slot = body.querySelector(`tr[data-key="m${r.id}"] [data-tx]`);
      if (slot && hash) patch(slot, txLink(hash, `tx ${shortId(hash)}`));
    }
    remember(live, rows);
    patch(region("rule"), html`Each train also has a market: open one to back it late or on time. In the market, late means ${lateWords(open.length ? open : rows)} or more.`);
    patch(region("replay"), replayBar(open.find((r) => r.train.replay)?.train));
    patch(region("plain"), html`An arrival counts only when two reporters read it separately, at the time, and agree. <a href="#/pool">See the pool</a>`);
  }

  function renderReplay(s: State | undefined, liveOpen: number, auto: "empty" | "down" | undefined) {
    const c = player.now();
    const t = Math.floor(c.t);
    const snap = snapshotAt(REPLAY, t);
    const rows = [...snap.markets.values()].map((m) => toRow(m, t, snap.oracle.get(m.id)));
    const { open, settled } = boardRows(rows);
    const watchedOpen = snap.watched.filter((w) => !w.arrived);
    const watchedDone = snap.watched.filter((w) => w.arrived);

    // Settled markets and arrived recordings share the top of the board, the latest to finish nearest the open rows,
    // so the settlement that just happened is always in view.
    type Item = { at: number; dueAt: number; key: string; markup: () => Html };
    const settledAt = (r: Row) => snap.index.settled.get(r.id)?.at ?? r.dueAt;
    const bySettle = [...settled].sort((a, b) => settledAt(b) - settledAt(a));
    const recentMarkets = bySettle.slice(0, SETTLED_ON_BOARD);
    const marketItems = settledRows(recorded, rows, recentMarkets, bySettle[0]?.id, true);
    const done: Item[] = [
      ...recentMarkets.map((r, i) => ({ at: settledAt(r), dueAt: r.dueAt, key: marketItems[i]!.key, markup: () => marketItems[i]!.markup })),
      ...watchedDone.map((w) => ({ at: w.arrivedAt ?? w.dueAt, dueAt: w.dueAt, key: w.key, markup: () => watchedMarkup(w) })),
    ]
      .sort((a, b) => b.at - a.at)
      .slice(0, SETTLED_ON_BOARD)
      .reverse();
    const upcoming: Item[] = [
      ...open.map((r) => ({ at: r.dueAt, dueAt: r.dueAt, key: `r${r.id}`, markup: () => rowMarkup(r, false, true) })),
      ...watchedOpen.map((w) => ({ at: w.dueAt, dueAt: w.dueAt, key: w.key, markup: () => watchedMarkup(w) })),
    ].sort((a, b) => a.dueAt - b.dueAt);

    const items = done.map((i) => ({ key: i.key, markup: i.markup() }));
    if (upcoming.length === 0) {
      items.push({
        key: "replay-end",
        markup: html`<tr class="row row--note"><td colspan="${COLS}"><b>Every train in this replay has arrived and settled.</b> Press Play again to watch the evening from ${hhmm(REPLAY.start)}.</td></tr>`,
      });
    }
    for (const i of upcoming) items.push({ key: i.key, markup: i.markup() });
    patchKeyed(body, items);
    for (const r of recentMarkets) {
      const hash = snap.index.settled.get(r.id)?.hash;
      const slot = body.querySelector(`tr[data-key="r${r.id}"] [data-tx]`);
      if (slot && hash) patch(slot, txLink(hash, `tx ${shortId(hash)}`));
    }
    remember(recorded, rows);

    clock.textContent = hhmmss(t);
    clock.setAttribute("aria-label", `Recorded UK time on ${REPLAY.title.replace(/^.* on /, "")}`);
    syncPanel(region("replay"), REPLAY, c, { auto, liveOpen });
    patch(region("rule"), html`Prices were per $1 paid out. Late means 5 minutes or more after the timetable.${REPLAY.watched.length ? " Watched rows were read minute by minute from two sources and never listed." : ""}`);
    patch(region("plain"), html`Settled by an oracle that wrote only when two reporters agreed on the arrival and their reads were fresh. <span class="quiet">${s?.error && !s.loaded ? "Testnet did not answer, so the live board is unavailable." : ""}</span>`);
  }

  function update(s: State | undefined) {
    if (s) last = s;
    const now = Math.floor(Date.now() / 1000);
    const liveRows = s?.loaded ? [...s.markets.values()].map((m) => toRow(m, now, s.oracle.get(m.id))) : [];
    const { open, settled } = boardRows(liveRows);
    // A closed market waiting on its arrival still counts as live for an hour; after that the replay may take the board.
    const liveOpen = open.filter((r) => r.state === "open" || (r.state === "closed" && now - r.closesAt < 3600)).length;
    const auto = !opts.replay && s !== undefined && wantsReplay(s, liveOpen, now);
    const replay = opts.replay === true || auto;

    if (replay !== replaying) {
      replaying = replay;
      main.classList.toggle("is-replay", replay);
      if (replay) player.begin();
      else {
        delete region("replay").dataset.panel;
        patch(region("replay"), html``);
        clock.setAttribute("aria-label", "UK time");
        clock.textContent = hhmmss(now);
      }
      document.title = replay ? `${REPLAY.title}: Late Train` : "Late Train: a deposit that comes back if your train is late";
    }
    patch(region("headings"), headings(replay));
    patch(region("replay-link"), replay ? html`` : replayLink(REPLAY));
    showRecord();

    if (replay) {
      patch(region("sync"), opts.replay || !s ? html`` : syncLine(s));
      renderReplay(s, liveOpen, auto ? (s?.loaded ? "empty" : s?.error ? "down" : "empty") : undefined);
      return;
    }
    if (!s) return;
    patch(region("sync"), syncLine(s));
    if (!s.loaded) {
      if (s.error) {
        patchKeyed(body, [{ key: "err", markup: html`<tr class="row row--note"><td colspan="${COLS}"><b>Testnet did not answer.</b> The board tries again every 10 seconds. If it keeps failing, the RPC at soroban-testnet.stellar.org may be down.</td></tr>` }]);
      } else {
        patchKeyed(body, skeletonRows());
      }
      return;
    }
    renderLive(s, liveRows, open, settled);
  }

  // The record line reads every contract once a minute at most; it never holds the board up.
  let alive = true;
  // It is live, so it stays off the replay, which must never read as live.
  const showRecord = () => patch(region("record"), replaying ? html`` : recordLine(cachedRecord()));
  const record = () => {
    showRecord();
    loadRecord().then(() => alive && showRecord(), () => undefined);
  };
  record();
  const recordTimer = setInterval(() => {
    if (document.visibilityState === "visible") record();
  }, 60_000);

  const off = player.subscribe(() => {
    if (replaying) update(last);
  });
  if (opts.replay) update(undefined);

  return {
    update,
    destroy() {
      alive = false;
      clearInterval(tick);
      clearInterval(recordTimer);
      off();
    },
  };
}
