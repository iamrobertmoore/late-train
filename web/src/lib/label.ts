/**
 * Reads what a market's on-chain `label`, `route` and oracle `subject` say about its train.
 *
 * The market contract stores only free text, so the board accepts a few shapes and takes
 * what it can find. The preferred label, which carries everything the board shows, is:
 *
 *   "16:06 Preston from Barrow-in-Furness"   scheduled arrival (UK time), destination, origin
 *
 * with the route "BIF-PRE" (origin-destination CRS), which is what the market opener writes.
 * Also understood: "15:57 VIC-BTN 1W80 GX", "15:57 London Victoria to Brighton", "1W80 GX VIC-BTN" (no time: the
 * board falls back to the market's closing time), and a route such as "gb-rail:VIC-BTN".
 * The oracle subject "gb-rail:arr:<RID>:<CRS>" gives the service date and the station.
 * A replay of a recorded train has a route starting "replay:" or a label starting "Replay";
 * the board labels it with the date it was recorded and never shows it as live.
 */
import { stationName } from "./stations";

export interface Train {
  /** A check market is a labelled test of the contracts, not a train. */
  check: boolean;
  /** A replay of a real train recorded earlier, run end to end on testnet. */
  replay: boolean;
  /** Scheduled arrival, "HH:MM" UK time, if the label carries it. */
  due?: string;
  /** Service date from the RID, "YYYY-MM-DD", if known. */
  date?: string;
  from?: string;
  to?: string;
  fromCrs?: string;
  toCrs?: string;
  headcode?: string;
  operator?: string;
  /** What to show when nothing else is known. */
  text: string;
}

const TIME = /\b([01]\d|2[0-3]):([0-5]\d)\b/;
const CRS_PAIR = /\b([A-Z]{3})\s*(?:-|>|\/)\s*([A-Z]{3})\b/;
const HEADCODE = /\b(\d[A-Z]\d{2})\b(?:\s+([A-Z]{2})\b)?/;
const NAMED = /(?:^|\s)([A-Z][\w'&().\s-]*?)\s+to\s+([A-Z][\w'&().\s-]*?)(?:\s*,|\s+\d[A-Z]\d{2}\b|$)/;
const NAMED_FROM = /^\s*(.+?)\s+from\s+(.+?)\s*$/;
const SUBJECT = /^(?:replay:)?gb-rail:arr:(\d{8})\d*:([A-Z]{3})$/;

export function isCheck(label: string, route: string): boolean {
  return /^check[:\s]/i.test(route) || /^check market/i.test(label.trim());
}

export function isReplay(label: string, route: string): boolean {
  return /^replay[:\s]/i.test(route) || /^replay\b/i.test(label.trim());
}

export function parseTrain(label: string, route = "", subject = ""): Train {
  const replay = isReplay(label, route);
  const text = label.trim().replace(/^replay\b[:,]?\s*(of\s+)?/i, "");
  const train: Train = { check: isCheck(text, route), replay, text };
  if (train.check) return train;

  const time = TIME.exec(text);
  if (time) train.due = `${time[1]}:${time[2]}`;

  const head = HEADCODE.exec(text);
  if (head) {
    train.headcode = head[1];
    if (head[2]) train.operator = head[2];
  }

  const rest = time ? text.replace(time[0], " ").trim() : text;
  const named = NAMED.exec(rest);
  const namedFrom = NAMED_FROM.exec(rest);
  const pair = CRS_PAIR.exec(text) ?? CRS_PAIR.exec(route);
  if (pair?.[1] && pair[2]) {
    train.fromCrs = pair[1];
    train.toCrs = pair[2];
  }
  if (namedFrom?.[1] && namedFrom[2]) {
    train.to = namedFrom[1].trim();
    train.from = namedFrom[2].trim();
  } else if (named?.[1] && named[2]) {
    train.from = named[1].trim();
    train.to = named[2].trim();
  } else if (pair?.[1] && pair[2]) {
    train.from = stationName(pair[1]);
    train.to = stationName(pair[2]);
  }

  const subj = SUBJECT.exec(subject);
  if (subj?.[1]) {
    const d = subj[1];
    train.date = `${d.slice(0, 4)}-${d.slice(4, 6)}-${d.slice(6, 8)}`;
    if (!train.to && subj[2]) {
      train.toCrs = subj[2];
      train.to = stationName(subj[2]);
    }
  }
  return train;
}
