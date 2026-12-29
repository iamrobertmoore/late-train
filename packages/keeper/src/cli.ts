#!/usr/bin/env node
// pnpm keeper <command> [options]. See packages/keeper/README.md.
import { readFileSync, writeFileSync } from 'node:fs';
import { parseArgs } from 'node:util';
import { Chain, short } from './chain.ts';
import { OPEN_DEFAULTS, loadDeployment, statePath } from './config.ts';
import { Keeper } from './keeper.ts';
import { log, logOut } from './log.ts';
import { parseUsdc } from './pick.ts';
import { describeSources, sourcesCsv, sourcesOf } from './sources.ts';
import { emptyState, loadState, type State } from './state.ts';
import { formatStats } from './stats.ts';

const USAGE = `usage: pnpm keeper <command> [options]

  open                 open markets on trains due 10 to 40 min from now (up to --max taking stakes),
                       and on up to --later trains due 2 to 26 hours from now;
                       a route with no record is first seeded from its operator's ORR punctuality
  open --dry-run       print what open would seed and list, and at what prices; sends nothing
  report --as a|b      report arrivals: a reads Darwin (marketplace); b reads TRUST when it is set up, else a Darwin relay
  settle               settle every market whose oracle outcome is final; refund any with no outcome 6 h after closing
  tick                 close early, open, report a, report b, settle, release deals, open later trains, once
  loop                 tick every --interval seconds until stopped
  scan                 show the trains open would pick now, without opening
  rebuild              rebuild the local state file from chain
  status               list the markets in the state file
  stats [--json]       totals for the market contract, from chain
  sources --out F      write which feed was behind each reporter's read in every settled market, as CSV;
                       --log <file> fills in from the keeper's log what the state file does not have
  back <market> <late|on-time> <usdc> [--identity treasury]
                       stake on a market (testnet USDC)

options: --max N (default ${OPEN_DEFAULTS.max})  --later N (default ${OPEN_DEFAULTS.later}, 0 for none)  --interval S (default 60)  --stations BHM,MAN,...
         --min M --max-minutes M (arrival window, default ${OPEN_DEFAULTS.minMinutes} to ${OPEN_DEFAULTS.maxMinutes})`;

async function main() {
  const { values, positionals } = parseArgs({
    allowPositionals: true,
    options: {
      as: { type: 'string' },
      max: { type: 'string' },
      later: { type: 'string' },
      out: { type: 'string' },
      log: { type: 'string' },
      interval: { type: 'string' },
      stations: { type: 'string' },
      min: { type: 'string' },
      'max-minutes': { type: 'string' },
      identity: { type: 'string' },
      'dry-run': { type: 'boolean' },
      json: { type: 'boolean' },
      help: { type: 'boolean', short: 'h' },
    },
  });
  const [cmd, ...rest] = positionals;
  if (!cmd || values.help) {
    process.stdout.write(`${USAGE}\n`);
    return;
  }
  const dep = loadDeployment();
  if (cmd === 'stats') {
    // From chain only: no state file is read or written.
    if (values.json) logOut.stream = process.stderr;
    const k = new Keeper(new Chain(dep), emptyState(dep.eventOracle, dep.market), '', { dryRun: true });
    const s = await k.stats();
    process.stdout.write(`${values.json ? JSON.stringify(s, null, 2) : formatStats(s)}\n`);
    return;
  }
  if (cmd === 'sources') {
    if (!values.out) throw new Error('sources needs --out <file.csv>');
    // The state file says which contract its ids belong to: the first one's overlap the current one's.
    const s = JSON.parse(readFileSync(statePath(), 'utf8')) as State;
    if (s.market !== dep.market && s.market !== dep.marketV1) throw new Error(`state file ${statePath()} is for a market contract not in deployments/testnet.json`);
    const found = sourcesOf(s, values.log ? readFileSync(values.log, 'utf8') : '');
    writeFileSync(values.out, sourcesCsv(s.market, found));
    log(describeSources(found));
    return;
  }
  const dryRun = !!values['dry-run'];
  if (dryRun && cmd !== 'open') throw new Error('--dry-run is for open only');
  const path = statePath();
  const existing = loadState(path, dep.eventOracle, dep.market);
  const state = existing ?? emptyState(dep.eventOracle, dep.market);
  const keeper = new Keeper(new Chain(dep), state, path, {
    stations: values.stations?.split(',').map((s) => s.trim().toUpperCase()).filter(Boolean),
    minMinutes: values.min ? Number(values.min) : undefined,
    maxMinutes: values['max-minutes'] ? Number(values['max-minutes']) : undefined,
    dryRun,
  });
  if (!existing && cmd !== 'rebuild') {
    log(`no state file at ${path}; rebuilding from chain first${dryRun ? ' (in memory only)' : ''}`);
    await keeper.rebuild();
  }
  const max = values.max ? Number(values.max) : OPEN_DEFAULTS.max;
  const later = values.later ? Number(values.later) : OPEN_DEFAULTS.later;
  switch (cmd) {
    case 'open':
      await keeper.open(max);
      await keeper.openLater(later);
      break;
    case 'report': {
      const who = values.as;
      if (who !== 'a' && who !== 'b') throw new Error('report needs --as a or --as b');
      await keeper.report(who);
      break;
    }
    case 'settle':
      await keeper.settle();
      break;
    case 'tick':
      await keeper.tick(max, later);
      break;
    case 'loop':
      await keeper.loop(max, values.interval ? Number(values.interval) : 60, later);
      break;
    case 'scan':
      await keeper.scan(max, later);
      break;
    case 'rebuild':
      await keeper.rebuild();
      break;
    case 'status':
      keeper.status();
      break;
    case 'back': {
      const [market, side, amount] = rest;
      if (!market || (side !== 'late' && side !== 'on-time') || !amount) throw new Error('usage: keeper back <market> <late|on-time> <usdc>');
      await keeper.back(Number(market), side, parseUsdc(amount), values.identity);
      break;
    }
    default:
      throw new Error(`unknown command "${cmd}"\n${USAGE}`);
  }
  await keeper.close();
}

main().catch((e) => {
  log(`error: ${short(e)}`);
  process.exit(1);
});
