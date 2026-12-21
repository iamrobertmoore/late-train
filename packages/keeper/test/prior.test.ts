import { describe, expect, it } from 'vitest';
import { lateShareFrom, loadPunctuality, operatorFor, priorFrom, pricesBps, seedPlan, PRIOR_TOTAL } from '../src/prior.ts';

const table = loadPunctuality();

describe('operator punctuality data', () => {
  it('names its source table, file and period', () => {
    expect(table.source.table).toMatch(/^Table 3133: Train punctuality at recorded station stops by operator/);
    expect(table.source.file).toMatch(/^https:\/\/dataportal\.orr\.gov\.uk\/media\/.*table-3133/);
    expect(table.source.period).toContain('Jul to Sep 2026');
  });

  it('matches the published national figures for Jul to Sep 2026', () => {
    expect(table.national.name).toBe('Great Britain');
    expect(table.national.quarter).toMatchObject({ within59s: 63.19, within3min: 81.69, within15min: 97.66 });
  });

  it('derives every late share and prior from the recorded figures', () => {
    for (const o of [table.national, ...table.operators]) {
      const b = o[o.basis];
      expect(b.within3min, o.name).not.toBeNull();
      expect(o.lateShare, o.name).toBeCloseTo(lateShareFrom(b.within3min!, b.within15min!), 3);
      expect(o.prior, o.name).toEqual(priorFrom(o.lateShare));
      expect(o.prior.total).toBe(PRIOR_TOTAL);
    }
  });

  it('gives no two operators the same Darwin code', () => {
    const codes = table.operators.flatMap((o) => o.darwinCodes ?? []);
    expect(new Set(codes).size).toBe(codes.length);
  });
});

describe('late share', () => {
  it('reads 5 minutes off the line from 3 to 15', () => {
    // within5 = 80 + (98 - 80) * 2/12 = 83
    expect(lateShareFrom(80, 98)).toBe(0.17);
    expect(lateShareFrom(100, 100)).toBe(0);
  });

  it('turns a share into a prior worth 20 trains', () => {
    expect(priorFrom(0.14)).toEqual({ late: 3, total: 20 });
    expect(priorFrom(0.397)).toEqual({ late: 8, total: 20 });
    expect(priorFrom(0.5, 10)).toEqual({ late: 5, total: 10 });
  });
});

describe('operator mapping', () => {
  it('matches Darwin operator codes', () => {
    expect(operatorFor(table, { operatorCode: 'XC', operator: 'CrossCountry' })).toMatchObject({ by: 'code', entry: { name: 'CrossCountry' } });
    expect(operatorFor(table, { operatorCode: 'LM', operator: 'LNR & WMR' }).entry.name).toBe('West Midlands Trains');
    expect(operatorFor(table, { operatorCode: 'GR', operator: 'LNER' }).entry.name).toBe('London North Eastern Railway');
    expect(operatorFor(table, { operatorCode: 'AW', operator: 'Transport for Wales' }).entry.name).toBe('TfW Rail');
    for (const code of ['TL', 'GN', 'SN', 'GX']) expect(operatorFor(table, { operatorCode: code }).entry.name).toBe('Greater Thameslink Railway');
  });

  it('falls back to the name when the code is missing or unknown', () => {
    expect(operatorFor(table, { operatorCode: '', operator: 'Northern' })).toMatchObject({ by: 'name', entry: { name: 'Northern Trains' } });
    expect(operatorFor(table, { operatorCode: 'ZZ', operator: 'transpennine  express' })).toMatchObject({ by: 'name', entry: { name: 'TransPennine Express' } });
    expect(operatorFor(table, { operator: 'LNR and WMR' }).entry.name).toBe('West Midlands Trains');
  });

  it('uses the national figure for an unknown operator', () => {
    expect(operatorFor(table, { operatorCode: 'ZZ', operator: 'Heritage Steam' })).toMatchObject({ by: 'national', entry: { name: 'Great Britain' } });
    expect(operatorFor(table, {})).toMatchObject({ by: 'national' });
  });
});

describe('seeding decision', () => {
  const prior = { late: 6, total: 20 };
  it('seeds a route with no record', () => {
    expect(seedPlan({ late: 0, total: 0 }, prior)).toEqual({ seed: true, late: 6, total: 20 });
  });
  it('leaves a route that has a record', () => {
    expect(seedPlan({ late: 0, total: 1 }, prior)).toMatchObject({ seed: false });
    expect(seedPlan({ late: 7, total: 30 }, prior)).toMatchObject({ seed: false, reason: 'route has a record (7 late of 30)' });
  });
  it('refuses a prior the contract would reject', () => {
    expect(seedPlan({ late: 0, total: 0 }, { late: 3, total: 2 })).toMatchObject({ seed: false });
    expect(seedPlan({ late: 0, total: 0 }, { late: 0, total: 0 })).toMatchObject({ seed: false });
  });
});

describe('prices', () => {
  it('mirrors the contract: (late + 1) / (total + 2) plus the margin, clamped', () => {
    expect(pricesBps({ late: 0, total: 0 }, 500)).toEqual({ late: 5250, onTime: 5250 });
    // Values read from testnet with `quote`, 21 Dec 2026.
    expect(pricesBps({ late: 0, total: 1 }, 500)).toEqual({ late: 3499, onTime: 7000 });
    expect(pricesBps({ late: 1, total: 1 }, 500)).toEqual({ late: 6999, onTime: 3500 });
    expect(pricesBps({ late: 4, total: 20 }, 500)).toEqual({ late: 2385, onTime: 8114 });
    expect(pricesBps({ late: 0, total: 1000 }, 500)).toEqual({ late: 200, onTime: 9800 });
  });
});
