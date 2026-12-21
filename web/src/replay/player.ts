/** The one replay clock the screens share, so the board and a market page stay on the same moment. */
import data from "./2026-12-21.json";
import { advance, DEFAULT_SPEED, type Clock } from "./timeline";
import type { ReplayData } from "./types";

export const REPLAY = data as ReplayData;

let clock: Clock = { t: REPLAY.start, speed: DEFAULT_SPEED, paused: false };
let started = false;
let last = 0;
let shown = -1;
let timer: ReturnType<typeof setInterval> | undefined;
const listeners = new Set<(c: Clock) => void>();

function emit(): void {
  shown = Math.floor(clock.t);
  for (const fn of listeners) fn(clock);
}

function tick(): void {
  const now = performance.now();
  clock = advance(clock, now - last, REPLAY.end);
  last = now;
  if (Math.floor(clock.t) !== shown) emit();
}

function run(): void {
  last = performance.now();
  timer ??= setInterval(tick, 200);
}

export function now(): Clock {
  return clock;
}

export function ended(): boolean {
  return clock.t >= REPLAY.end;
}

/** Starts the clock the first time a replay is shown. A start time or speed (from the URL) moves it. */
export function begin(opts: { at?: number; speed?: number } = {}): void {
  if (opts.at !== undefined) clock = { ...clock, t: opts.at };
  if (opts.speed !== undefined) clock = { ...clock, speed: opts.speed };
  if (!started || opts.at !== undefined) {
    started = true;
    clock = { ...clock, paused: clock.t >= REPLAY.end };
  }
  run();
  emit();
}

export function play(): void {
  if (ended()) clock = { ...clock, t: REPLAY.start };
  clock = { ...clock, paused: false };
  run();
  emit();
}

export function pause(): void {
  tick();
  clock = { ...clock, paused: true };
  emit();
}

export function setSpeed(speed: number): void {
  tick();
  clock = { ...clock, speed };
  emit();
}

export function subscribe(fn: (c: Clock) => void): () => void {
  listeners.add(fn);
  return () => {
    listeners.delete(fn);
    if (listeners.size === 0 && timer !== undefined) {
      clearInterval(timer);
      timer = undefined;
    }
  };
}
