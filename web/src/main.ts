import "./styles/app.css";
import { refreshBalance, subscribe as onAccount } from "./wallet";
import { parseRoute } from "./router";
import { start, state, subscribe } from "./store";
import { mountAccountBar } from "./ui/accountbar";
import { mountBoard } from "./ui/board";
import { mountMarket } from "./ui/market";
import type { View } from "./ui/parts";
import { mountPool } from "./ui/pool";
import { mountRecord } from "./ui/record";
import { mountPay } from "./ui/pay";
import { mountAsk } from "./ui/ask";
import { mountDeal } from "./ui/deal";
import { mountDeposits } from "./ui/deposits";
import { mountFool } from "./ui/fool";
import { mountReplayMarket } from "./ui/replaymarket";
import * as player from "./replay/player";
import { parseAt } from "./replay/timeline";

let main = document.querySelector<HTMLElement>("#main")!;
let view: View | undefined;
let firstRoute = true;

function route(): void {
  view?.destroy?.();
  // A fresh, empty <main> for every screen. Screens listen on it, so a kept one would still carry the last
  // screen's submit handler, and one press would then back every train opened since the page loaded.
  const fresh = main.cloneNode(false) as HTMLElement;
  main.replaceWith(fresh);
  main = fresh;
  const r = parseRoute(location.hash);
  if ((r.name === "replay" || r.name === "replay-market") && (r.at || r.speed)) player.begin({ at: parseAt(player.REPLAY, r.at), speed: r.speed });
  view =
    r.name === "market"
      ? mountMarket(main, r.id, r.side)
      : r.name === "replay-market"
        ? mountReplayMarket(main, r.id)
        : r.name === "pool"
          ? mountPool(main)
          : r.name === "record"
            ? mountRecord(main)
            : r.name === "pay"
              ? mountPay(main, r.market, r.request)
              : r.name === "deal"
                ? mountDeal(main, r.id, r.request)
                : r.name === "deposits"
                  ? mountDeposits(main, r.address)
                : r.name === "ask"
                  ? mountAsk(main)
                  : r.name === "fool"
                    ? mountFool(main)
                    : mountBoard(main, { replay: r.name === "replay" });
  if (r.name === "pool") document.title = "The pool: Late Train";
  else if (r.name === "board") document.title = "Late Train: a deposit that comes back if your train is late";
  const nav = r.name === "pool" || r.name === "record" ? "record" : r.name === "fool" ? "none" : r.name === "pay" || r.name === "deal" || r.name === "deposits" || r.name === "ask" ? "pay" : "board";
  for (const a of document.querySelectorAll<HTMLAnchorElement>("[data-nav]")) {
    if (a.dataset.nav === nav) a.setAttribute("aria-current", "page");
    else a.removeAttribute("aria-current");
  }
  view.update(state);
  if (!firstRoute) {
    main.querySelector<HTMLElement>("h1")?.focus({ preventScroll: true });
    window.scrollTo({ top: 0 });
  }
  firstRoute = false;
}

window.addEventListener("hashchange", route);
subscribe((s) => view?.update(s));
subscribe(refreshBalance);
onAccount(() => view?.update(state));
mountAccountBar(document.querySelector<HTMLElement>("#account")!);
route();
start();
