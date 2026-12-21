import "./styles/app.css";
import { subscribe as onAccount } from "./account";
import { parseRoute } from "./router";
import { start, state, subscribe } from "./store";
import { mountAccountBar } from "./ui/accountbar";
import { mountBoard } from "./ui/board";
import { mountMarket } from "./ui/market";
import type { View } from "./ui/parts";
import { mountPool } from "./ui/pool";

const main = document.querySelector<HTMLElement>("#main")!;
let view: View | undefined;
let firstRoute = true;

function route(): void {
  view?.destroy?.();
  const r = parseRoute(location.hash);
  view = r.name === "market" ? mountMarket(main, r.id, r.side) : r.name === "pool" ? mountPool(main) : mountBoard(main);
  document.title = r.name === "pool" ? "The pool: Late Train" : r.name === "board" ? "Late Train: arrivals you can back" : document.title;
  for (const a of document.querySelectorAll<HTMLAnchorElement>("[data-nav]")) {
    if (a.dataset.nav === (r.name === "market" ? "board" : r.name)) a.setAttribute("aria-current", "page");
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
onAccount(() => view?.update(state));
mountAccountBar(document.querySelector<HTMLElement>("#account")!);
route();
start();
