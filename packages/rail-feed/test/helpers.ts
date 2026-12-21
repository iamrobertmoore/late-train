import { readFileSync } from 'node:fs';
import type { FetchLike } from '../src/types.ts';

export const fixture = (name: string): string => readFileSync(new URL(`./fixtures/${name}`, import.meta.url), 'utf8');

export interface Call {
  url: string;
  headers: Record<string, string>;
}

/** A fetch that answers from fixtures by URL prefix (after the base). Unknown paths get `fallback`. */
export function fakeFetch(routes: Record<string, string | { status: number; body: string }>, fallback: { status: number; body: string } = { status: 404, body: '' }) {
  const calls: Call[] = [];
  const fn: FetchLike = async (url, init) => {
    calls.push({ url, headers: init?.headers ?? {} });
    const path = url.replace(/^https?:\/\/[^/]+\/?/, '');
    const hit = Object.keys(routes).find((p) => `/${path}`.includes(`/${p}`));
    const r = hit === undefined ? fallback : routes[hit];
    const res = typeof r === 'string' ? { status: 200, body: fixture(r) } : r;
    return { status: res.status, text: async () => res.body };
  };
  return { fetch: fn, calls };
}

/** Unix seconds for a UTC wall time. */
export const utc = (s: string) => Date.parse(`${s}Z`) / 1000;
