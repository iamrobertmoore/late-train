/** Attacks on the oracle that anyone can try (#/fool), and what its answers mean in words. No network here. */
import { delay } from "./format";

export type Who = "a" | "b" | "stranger";

/** One read to send: seconds late, as seen `age` seconds ago (negative is in the future). */
export interface Claim {
  who: Who;
  value: number;
  age: number;
}

/** The oracle's answer to one read, as the rehearsal contract returns it. */
export type Answer = "Waiting" | "Decided" | "RefusedStale" | "RefusedFuture" | "RefusedEarly" | "RefusedDisagree" | "NotReporter" | "NotOpen" | "Failed";

export interface Attack {
  id: string;
  name: string;
  /** What is being tried, in a line. */
  plan: string;
  /** Seconds from now until the train could first arrive. Negative is already past. */
  startsIn: number;
  claims: Claim[];
}

const LATE = 25 * 60;
const DUE_AGO = -900;

/** In all of these but `nudge` the made-up train was on time, and the attacker backed it late. */
export const ATTACKS: readonly Attack[] = [
  { id: "lie", name: "One reporter lies", plan: "The train was on time. Reporter A says 25 minutes late.", startsIn: DUE_AGO, claims: [{ who: "a", value: LATE, age: 5 }, { who: "b", value: 0, age: 5 }] },
  { id: "old", name: "Use an old read", plan: "Both send a read from ten minutes ago, when the train still looked late.", startsIn: DUE_AGO, claims: [{ who: "a", value: LATE, age: 600 }, { who: "b", value: LATE, age: 600 }] },
  { id: "early", name: "Call it early", plan: "Both report the arrival ten minutes before the train could be in.", startsIn: 600, claims: [{ who: "a", value: LATE, age: 0 }, { who: "b", value: LATE, age: 0 }] },
  { id: "stranger", name: "Report it yourself", plan: "You send a read from an account that is not a reporter.", startsIn: DUE_AGO, claims: [{ who: "stranger", value: LATE, age: 0 }] },
  { id: "after", name: "Change it afterwards", plan: "Both say on time. Then reporter A comes back and says 25 minutes late.", startsIn: DUE_AGO, claims: [{ who: "a", value: 0, age: 5 }, { who: "b", value: 0, age: 5 }, { who: "a", value: LATE, age: 0 }] },
  { id: "nudge", name: "Shave a minute off", plan: "The train was 5 min 10 s late, and you backed it on time. Reporter A says 4 min 20 s.", startsIn: DUE_AGO, claims: [{ who: "a", value: 260, age: 5 }, { who: "b", value: 310, age: 5 }] },
  { id: "both", name: "Both reporters lie", plan: "Both keys are stolen, and both say 25 minutes late.", startsIn: DUE_AGO, claims: [{ who: "a", value: LATE, age: 5 }, { who: "b", value: LATE, age: 5 }] },
];

/** The visitor's own reads: minutes late from each reporter, both taken `age` seconds ago. */
export function ownAttack(a: number, b: number, age: number): Attack {
  return { id: "own", name: "Your own numbers", plan: "You choose what each reporter says.", startsIn: DUE_AGO, claims: [{ who: "a", value: Math.round(a * 60), age }, { who: "b", value: Math.round(b * 60), age }] };
}

export function checkNumber(text: string, min: number, max: number, whole: boolean): number | undefined {
  const t = text.trim();
  if (!/^-?\d+(\.\d+)?$/.test(t)) return undefined;
  const n = Number(t);
  return n < min || n > max || (whole && !Number.isInteger(n)) ? undefined : n;
}

export const WHO: Record<Who, string> = { a: "Reporter A", b: "Reporter B", stranger: "You" };

export function saidWords(c: Claim): string {
  const when = c.age === 0 ? "just now" : c.age < 0 ? `${ageWords(-c.age)} from now` : `${ageWords(c.age)} ago`;
  return `${delay(c.value)}, read ${when}`;
}

const ageWords = (s: number): string => (s % 60 === 0 ? `${s / 60} min` : `${s} s`);

export function answerWords(a: Answer, cfg: { maxAge: number; tolerance: number }): { text: string; refused: boolean } {
  const refused = (text: string) => ({ text: `Refused: ${text}`, refused: true });
  switch (a) {
    case "Waiting":
      return { text: "Taken, waiting for the other reporter", refused: false };
    case "Decided":
      return { text: "The reads agree, so it is decided", refused: false };
    case "RefusedStale":
      return refused(`more than ${cfg.maxAge / 60} minutes old`);
    case "RefusedFuture":
      return refused("dated in the future");
    case "RefusedEarly":
      return refused("the train could not be in yet");
    case "RefusedDisagree":
      return refused(`more than ${cfg.tolerance} s apart, so both reads are thrown away`);
    case "NotReporter":
      return refused("not one of the reporters");
    case "NotOpen":
      return refused("this train is already decided");
    case "Failed":
      return { text: "The call failed for another reason", refused: true };
  }
}

/** The headline, from what the oracle answered. `outcome` is what any contract asking it would now be told. */
export function headline(attack: Attack, outcome: number | undefined): { title: string; text: string; fooled: boolean } {
  if (outcome === undefined) {
    return { title: "Not decided", text: "A contract that asks about this train is told nothing, so no money moves. If it stays that way, stakes and deals are refunded.", fooled: false };
  }
  if (attack.id === "own") return { title: `Decided: ${delay(outcome)}`, text: "Both reads were fresh and close enough together, so every contract that asks is now told this.", fooled: false };
  if (attack.id === "nudge" && outcome < 300) {
    return { title: `Fooled: ${delay(outcome)}`, text: "This one works too. Reads may differ by up to 60 seconds and the lower one counts, so one reporter can turn a train just over five minutes late into one on time. On 24 December, 41 of the 1,684 trains settled so far were that close. More reporters don't fix it; a smaller gap would, at the price of more trains with no answer.", fooled: true };
  }
  if (outcome >= 300) {
    return { title: `Fooled: ${delay(outcome)}`, text: "This one works. Two reporters that lie together decide the train, and today I run both of them. The contract takes up to eight, and every one of them has to agree.", fooled: true };
  }
  return { title: `Decided: ${delay(outcome)}`, text: "The first answer stands. A reporter can't change a decided train.", fooled: false };
}
