/** One market of the recorded evening: the oracle's two reads landing at their recorded times, agreement, and every real transaction. */
import { contractLink, accountLink, ATTRIBUTION, NOTICE, trainNames, txLink, type View } from "./parts";
import { hhmm, hhmmss, priceExact, shortId, usd } from "../lib/format";
import { toRow, type MarketRecord, type Row } from "../lib/model";
import { oraclePanel } from "../lib/oracle";
import * as player from "../replay/player";
import { indexAt, marketAt, oracleAt } from "../replay/timeline";
import type { ReplayMarket } from "../replay/types";
import { html, patch, type Html } from "./dom";
import { plates, positionsTable } from "./market";
import { syncPanel } from "./replaybar";

const REPLAY = player.REPLAY;

function statusBlock(r: Row, rm: ReplayMarket, t: number): Html {
  if (r.result) {
    const who = r.state === "late" ? "late" : "on time";
    const paid = r.result.paid > 0n ? `Everyone who backed ${who} was paid in the settlement transaction itself.` : `No one had backed ${who}, so nothing was paid out.`;
    return html`<div class="result result--${r.state}"><b>${r.result.text}</b><p>${paid} ${txLink(rm.settleTx, `Settlement tx ${shortId(rm.settleTx)}`)}</p></div>`;
  }
  if (r.state === "open") {
    return html`<div class="result result--closed"><b>Backing is off in a replay</b><p>On the day this market took stakes until ${hhmm(rm.closesAt)}, at ${priceExact(BigInt(rm.priceLate))} for late and ${priceExact(BigInt(rm.priceOn))} for on time.</p></div>`;
  }
  const waiting = rm.reports.some((x) => x.at <= t) ? "One read is in; the oracle needs both to agree." : "The reporters are reading the feed for the arrival.";
  return html`<div class="result result--closed"><b>Stakes closed at ${hhmm(rm.closesAt)}</b><p>${waiting}</p></div>`;
}

/** A pay-on-arrival deal on this train: waiting while it runs, then paid or refunded at its recorded release. */
function dealBlock(rm: ReplayMarket, t: number): Html {
  const deals = (REPLAY.deals ?? []).filter((d) => d.market === rm.id);
  return html`${deals.map((d) => {
    const limit = d.maxDelay % 60 === 0 ? `${d.maxDelay / 60} minutes` : `${d.maxDelay} seconds`;
    if (t < d.releasedAt) {
      return html`<div class="result result--closed"><b>Pay on arrival: ${usd(BigInt(d.amount))} held</b><p>Deposit ${d.id} pays the recipient if this train arrives within ${limit} of its timetable, and refunds the payer if not.</p></div>`;
    }
    const paid = d.payee === "recipient";
    return html`<div class="result${paid ? " result--paid" : ""}"><b>${paid ? "Paid" : "Refunded"} on arrival: ${usd(BigInt(d.amount))}</b><p>Deposit ${d.id} ${paid ? "paid the recipient" : "refunded the payer"} at ${hhmmss(d.releasedAt)}: the train ${paid ? "arrived" : "did not arrive"} within ${limit} of its timetable. ${txLink(d.releaseTx, `Release tx ${shortId(d.releaseTx)}`)}</p></div>`;
  })}`;
}

function oracleTable(rm: ReplayMarket, t: number): Html {
  const ev = oracleAt(rm, t);
  const p = oraclePanel(ev, REPLAY.reporters, REPLAY.cfg, t);
  const tone = (state: string) => (["Agrees", "Fresh", "Final", "Counted"].includes(state) ? "ok" : ["Disagrees", "Stale", "Disputed"].includes(state) ? "bad" : "");
  return html`<table class="data oracle">
    <caption>Oracle check <span class="quiet subject">${ev.subject}</span></caption>
    <thead><tr><th scope="col">Check</th><th scope="col">Reading</th><th scope="col">State</th></tr></thead>
    <tbody>
      ${p.lines.map((l, i) => {
        const rep = rm.reports.find((x) => x.reporter === l.reporter && x.at <= t);
        const said = rep?.said ? html`<small class="said">${rep.source === "marketplace" ? "Rail Data Marketplace said " : rep.source === "relay" ? "The Darwin relay said " : "The source said "}${rep.said}. ${txLink(rep.tx, `Report tx ${shortId(rep.tx)}`)}</small>` : rep ? html`<small class="said">${txLink(rep.tx, `Report tx ${shortId(rep.tx)}`)}</small>` : "";
        return html`<tr><td>Reporter ${"AB"[i] ?? i + 1} ${accountLink(l.reporter)}</td><td>${l.reading}${said}</td><td class="${tone(l.state)}">${l.state}</td></tr>`;
      })}
      <tr><td>Freshness</td><td>${p.freshness}</td><td class="${tone(p.freshState)}">${p.freshState}</td></tr>
      <tr><td>Agreement</td><td>${p.agreement.text}</td><td class="${tone(p.agreement.state)}">${p.agreement.state}</td></tr>
      <tr><td>Refusals on chain</td><td>${p.refusals === 0 ? "None" : `${p.refusals} refused ${p.refusals === 1 ? "read" : "reads"}`}</td><td class="${p.refusals ? "bad" : ""}">${p.refusals}</td></tr>
      <tr><td>Decision</td><td>${p.decision.text}</td><td class="${tone(p.decision.state)}">${p.decision.state}</td></tr>
    </tbody>
  </table>`;
}

function chainPanel(rm: ReplayMarket, m: MarketRecord, t: number): Html {
  return html`<dl class="facts">
    <div><dt>Staked</dt><dd>${usd(m.staked)}</dd></div>
    <div><dt>Positions</dt><dd>${m.positions.length}</dd></div>
    <div><dt>Pays if late</dt><dd>${usd(m.paysIfLate)}</dd></div>
    <div><dt>Pays if on time</dt><dd>${usd(m.paysIfOn)}</dd></div>
    <div><dt>Price, late</dt><dd>${priceExact(m.priceLate)}</dd></div>
    <div><dt>Price, on time</dt><dd>${priceExact(m.priceOn)}</dd></div>
    <div><dt>Late means</dt><dd>${m.lateAfter / 60} minutes or more after the timetable</dd></div>
    <div><dt>Route record</dt><dd>${rm.route}</dd></div>
    <div><dt>Market contract</dt><dd>${contractLink(REPLAY.market)}</dd></div>
    <div><dt>Oracle contract</dt><dd>${contractLink(REPLAY.oracle)}</dd></div>
    ${rm.openTx ? html`<div><dt>Oracle event opened</dt><dd>${txLink(rm.openTx, shortId(rm.openTx))}</dd></div>` : ""}
    <div><dt>Listed</dt><dd>${txLink(rm.listTx, `${shortId(rm.listTx)}, ${hhmmss(rm.listedAt)}`)}</dd></div>
    <div><dt>Settled</dt><dd>${t >= rm.settledAt ? txLink(rm.settleTx, `${shortId(rm.settleTx)}, ${hhmmss(rm.settledAt)}`) : "Not yet"}</dd></div>
  </dl>`;
}

export function mountReplayMarket(main: HTMLElement, id: number): View {
  const rm = REPLAY.markets.find((x) => x.id === id);
  main.innerHTML = html`
    <nav class="crumbs" aria-label="Breadcrumb"><a href="#/replay">Replay board</a> <span aria-hidden="true">/</span> <span aria-current="page">Market ${id}</span></nav>
    <div data-region="replay"></div>
    <div class="split">
      <section class="panel" aria-labelledby="market-title">
        <header class="panel__head" data-region="head"><h1 id="market-title" tabindex="-1">Market ${id}</h1></header>
        <div class="panel__body">
          <div data-region="plates"></div>
          <div data-region="stake"></div>
          <div data-region="deal"></div>
          <div data-region="oracle"></div>
        </div>
      </section>
      <aside class="panel" aria-labelledby="chain-title">
        <header class="panel__head"><h2 id="chain-title">On chain</h2><p>Stellar testnet, 21 Dec</p></header>
        <div class="panel__body">
          <div data-region="chain"></div>
          <h3>Positions</h3>
          <div data-region="positions"></div>
        </div>
      </aside>
    </div>
    <div class="plain"><p>${ATTRIBUTION}</p><p><strong>${NOTICE}</strong></p></div>`.value;

  const region = (name: string) => main.querySelector<HTMLElement>(`[data-region=${name}]`)!;

  main.addEventListener("click", (e) => {
    const b = (e.target as HTMLElement).closest<HTMLButtonElement>("[data-replay]");
    if (!b) return;
    if (b.dataset.replay === "toggle") (player.now().paused || player.ended() ? player.play : player.pause)();
    else if (b.dataset.replay === "speed") player.setSpeed(Number(b.dataset.speed));
  });

  function render(): void {
    const c = player.now();
    const t = Math.floor(c.t);
    syncPanel(region("replay"), REPLAY, c);

    if (!rm) {
      patch(region("plates"), html`<p class="quiet">Market ${id} is not part of this replay.</p>`);
      return;
    }
    const m = marketAt(rm, t);
    if (!m) {
      patch(region("head"), html`<div><h1 id="market-title" tabindex="-1">${rm.label}</h1></div><p>Market ${id}</p>`);
      patch(region("plates"), html`<p class="quiet">On the day this market was listed at ${hhmmss(rm.listedAt)}. The replay is at ${hhmmss(t)}.</p>`);
      return;
    }
    const row = toRow(m, t, oracleAt(rm, t));
    const names = trainNames(row.train);
    document.title = `Replay: ${names.to}, ${hhmm(row.dueAt)}: Late Train`;
    patch(
      region("head"),
      html`<div><h1 id="market-title" tabindex="-1">${names.to}${names.from ? html`<br><span class="from-line">from ${names.from}</span>` : ""}</h1></div><p>Market ${id}${rm.headcode ? `, ${rm.headcode}` : ""}</p>`,
    );
    patch(region("plates"), plates(row, m));
    patch(region("stake"), statusBlock(row, rm, t));
    patch(region("deal"), dealBlock(rm, t));
    patch(region("oracle"), oracleTable(rm, t));
    patch(region("chain"), chainPanel(rm, m, t));
    patch(region("positions"), positionsTable(m, indexAt(REPLAY, t), t >= rm.closesAt ? "No one backed this train." : "No one has backed this train yet."));
  }

  player.begin();
  const off = player.subscribe(render);
  return {
    update: render,
    destroy: off,
  };
}
