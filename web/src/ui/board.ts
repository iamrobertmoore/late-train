/** The home screen: one departure board, a price cell per row, settled rows written in. */
import { hhmm, hhmmss, priceExact, shortId } from "../lib/format";
import { boardRows, nextListingHint, toRow, type Row } from "../lib/model";
import type { State } from "../store";
import { html, patch, patchKeyed, type Html } from "./dom";
import { ATTRIBUTION, NOTICE, replayBar, syncLine, trainNames, txLink, type View } from "./parts";

/** How many settled rows stay on the board above the open ones. */
const SETTLED_ON_BOARD = 3;
const COLS = 6;

function lateWords(rows: Row[]): string {
  const secs = rows[0] ? rows[0].lateFrom - rows[0].dueAt : 300;
  return secs % 60 === 0 ? `${secs / 60} minutes` : `${secs} seconds`;
}

function priceCell(r: Row, side: "late" | "ontime", names: { to: string }): Html {
  const bps = side === "late" ? r.priceLate : r.priceOn;
  const words = side === "late" ? "late" : "on time";
  if (r.state !== "open") return html`<td class="price"><span class="price-off">Closed</span></td>`;
  return html`<td class="price"><a class="price-btn${side === "late" ? " price-btn--late" : ""}" href="#/market/${r.id}?side=${side}" aria-label="Back the ${hhmm(r.dueAt)} to ${names.to} ${words} at ${priceExact(bps)} per $1 paid out">${priceExact(bps)}</a></td>`;
}

function tags(r: Row): Html {
  return html`${r.train.replay ? html` <span class="tag">Replay</span>` : ""}`;
}

function rowMarkup(r: Row, writeIn: boolean): Html {
  const names = trainNames(r.train);
  const head = html`
    <td class="due">${hhmm(r.dueAt)}</td>
    <td class="to"><a href="#/market/${r.id}">${names.to}</a>${tags(r)}<span class="to__sub" aria-hidden="true"><span class="to__from">${names.from}</span><span class="to__exp exp--${r.expected.tone}">${r.expected.text}</span></span></td>
    <td class="from">${names.from}${r.train.headcode ? html` <span class="hc">${r.train.headcode}</span>` : ""}</td>
    <td class="exp exp--${r.expected.tone}">${r.expected.text}</td>`;
  if (r.result) {
    const cls = r.state === "late" ? "paid" : r.state === "void" ? "void" : "ontime";
    return html`<tr class="row ${cls}" data-id="${r.id}">${head}<td class="price" colspan="2"><div class="paid__line${writeIn ? " write-in" : ""}"><b>${r.result.text}</b><span data-tx></span></div></td></tr>`;
  }
  return html`<tr class="row" data-id="${r.id}" data-state="${r.state}">${head}${priceCell(r, "late", names)}${priceCell(r, "ontime", names)}</tr>`;
}

function skeletonRows(): { key: string; markup: Html }[] {
  return [0, 1, 2, 3].map((i) => ({
    key: `sk${i}`,
    markup: html`<tr class="row row--skeleton" aria-hidden="true"><td class="due"><span class="sk sk--s"></span></td><td class="to"><span class="sk"></span></td><td class="from"><span class="sk"></span></td><td class="exp"><span class="sk sk--s"></span></td><td class="price"><span class="sk sk--btn"></span></td><td class="price"><span class="sk sk--btn"></span></td></tr>`,
  }));
}

export function mountBoard(main: HTMLElement): View {
  main.innerHTML = html`
    <div class="head">
      <div>
        <h1 tabindex="-1">Arrivals you can back</h1>
        <p>Back a train late or on time. It pays out the minute it arrives.</p>
      </div>
      <p class="sync" data-region="sync" aria-live="polite"></p>
    </div>
    <div data-region="replay"></div>
    <section class="board" aria-label="Arrivals board">
      <table>
        <thead>
          <tr>
            <th scope="col">Due</th>
            <th scope="col">Arriving at</th>
            <th scope="col" class="from">From</th>
            <th scope="col" class="exp">Expected</th>
            <th scope="col" class="price">Back late</th>
            <th scope="col" class="price">Back on time</th>
          </tr>
        </thead>
        <tbody data-rows></tbody>
        <tfoot>
          <tr><td colspan="${COLS}"><div class="board__foot">
            <small data-region="rule">Prices are per $1 paid out. Late means 5 minutes or more after the timetable.</small>
            <span class="clock" data-clock aria-label="UK time">${hhmmss(Date.now() / 1000)}</span>
            <small>${ATTRIBUTION}</small>
          </div></td></tr>
        </tfoot>
      </table>
    </section>
    <div class="plain">
      <p>Settled by an oracle that writes only when two reads of the feed agree and are fresh. <a href="#/pool">See the pool</a></p>
      <p><strong>${NOTICE}</strong></p>
    </div>`.value;

  const body = main.querySelector<HTMLElement>("[data-rows]")!;
  const clock = main.querySelector<HTMLElement>("[data-clock]")!;
  const tick = setInterval(() => (clock.textContent = hhmmss(Date.now() / 1000)), 1000);

  // A row writes in once: the newest result when the board first loads, and any row that settles while it is on screen.
  // The class stays on for a few seconds so a re-render (a tx link arriving) never cuts the line short.
  const seen = new Map<number, boolean>();
  const writing = new Map<number, number>();
  let first = true;

  // The whole row opens the market, not only its name.
  body.addEventListener("click", (e) => {
    const t = e.target as HTMLElement;
    if (t.closest("a, button")) return;
    const tr = t.closest<HTMLElement>("tr[data-id]");
    if (tr) location.hash = `#/market/${tr.dataset.id}`;
  });

  return {
    update(s) {
      patch(main.querySelector("[data-region=sync]")!, syncLine(s));
      if (!s.loaded) {
        if (s.error) {
          patchKeyed(body, [{ key: "err", markup: html`<tr class="row row--note"><td colspan="${COLS}"><b>Testnet did not answer.</b> The board tries again every 10 seconds. If it keeps failing, the RPC at soroban-testnet.stellar.org may be down.</td></tr>` }]);
        } else {
          patchKeyed(body, skeletonRows());
        }
        return;
      }
      const now = Math.floor(Date.now() / 1000);
      const rows = [...s.markets.values()].map((m) => toRow(m, now, s.oracle.get(m.id)));
      const { open, settled } = boardRows(rows);
      const recent = settled.slice(0, SETTLED_ON_BOARD).reverse();
      const newest = settled[0]?.id;

      const items = recent.map((r) => {
        if (seen.get(r.id) === false || (first && r.id === newest)) writing.set(r.id, Date.now() + 4000);
        const writeIn = (writing.get(r.id) ?? 0) > Date.now();
        return { key: `m${r.id}`, markup: rowMarkup(r, writeIn) };
      });
      if (open.length === 0) {
        items.push({
          key: "empty",
          markup: html`<tr class="row row--note"><td colspan="${COLS}"><b>No trains are listed right now.</b> ${nextListingHint(now)}</td></tr>`,
        });
      }
      for (const r of open) items.push({ key: `m${r.id}`, markup: rowMarkup(r, false) });
      patchKeyed(body, items);
      // Settlement links arrive from the event feed after the rows; filling them in place keeps the write-in running.
      for (const r of recent) {
        const hash = s.events.index.settled.get(r.id)?.hash;
        const slot = body.querySelector(`tr[data-id="${r.id}"] [data-tx]`);
        if (slot && hash) patch(slot, txLink(hash, `tx ${shortId(hash)}`));
      }
      for (const r of rows) seen.set(r.id, r.result !== undefined);
      first = false;

      patch(main.querySelector("[data-region=rule]")!, html`Prices are per $1 paid out. Late means ${lateWords(open.length ? open : rows)} or more after the timetable.`);
      patch(main.querySelector("[data-region=replay]")!, replayBar(open.find((r) => r.train.replay)?.train));
    },
    destroy() {
      clearInterval(tick);
    },
  };
}
