import { describe, expect, it } from 'vitest';
import { BackedUpSource, TrustSource, uidOf, type TrustMessage } from '../src/trust.ts';
import { trustEnv } from '../src/trust-stream.ts';
import type { ArrivalRead, ArrivalSource } from '../src/types.ts';
import { utc } from './helpers.ts';

const RID = '202612227145391'; // G45391 on 22 Dec 2026
const ID = '652O22MG22';
const STA = utc('2026-12-22T10:50:00');
const hint = { destCrs: 'BHM', sta: STA, trainid: '2O22' };
const ms = (s: number) => String(s * 1000);
const msg = (msg_type: string, body: Record<string, string>): TrustMessage => ({ header: { msg_type }, body: { train_id: ID, ...body } });
const activation = (over = {}) => msg('0001', { train_uid: 'G45391', tp_origin_timestamp: '2026-12-22', ...over });
const arrival = (actual: number, over = {}) =>
  msg('0003', { event_type: 'ARRIVAL', loc_stanox: '65630', gbtt_timestamp: ms(STA), planned_timestamp: ms(STA - 30), actual_timestamp: ms(actual), ...over });

/** A source that has read `batch`, with the feed and the clock at `now`. */
const at = (now: number, ...batch: TrustMessage[]) => {
  const s = new TrustSource({ clock: () => now });
  s.ingest(batch, now);
  return s;
};

describe('train ids', () => {
  it('reads the timetable UID and date out of a Darwin RID', () => {
    expect(uidOf(RID)).toEqual({ uid: 'G45391', date: '2026-12-22' });
    expect(uidOf('202612218709630')).toEqual({ uid: 'W09630', date: '2026-12-21' });
    expect(uidOf('nonsense')).toBeNull();
    expect(uidOf('202612220145391')).toBeNull();
  });
});

describe('arrivals from TRUST', () => {
  it('finds a train by the UID it was activated under and gives the delay', async () => {
    const r = await at(STA + 500, activation(), arrival(STA + 360)).arrival(RID, { ...hint, trainid: undefined });
    expect(r).toMatchObject({ source: 'trust', state: 'arrived', delaySeconds: 360, readAt: STA + 500, staLocal: '2026-12-22T10:50:00', ataLocal: '2026-12-22T10:56:00' });
  });

  it('waits for an arrival sent before the time it states', async () => {
    const early = at(STA - 20, activation(), arrival(STA + 60));
    expect(await early.arrival(RID, hint)).toMatchObject({ state: 'pending', reason: 'arriving' });
  });

  it('takes a correction over what it corrects', async () => {
    const s = at(STA + 500, activation(), arrival(STA + 60), arrival(STA + 360, { correction_ind: 'true' }));
    expect(await s.arrival(RID, hint)).toMatchObject({ delaySeconds: 360 });
  });

  it('matches by headcode, day and public time when the activation was missed', async () => {
    expect(await at(STA + 90, arrival(STA + 60)).arrival(RID, hint)).toMatchObject({ state: 'arrived', delaySeconds: 60 });
    expect(await at(STA + 90, arrival(STA + 60)).arrival(RID, { ...hint, trainid: undefined })).toMatchObject({ state: 'pending' });
    expect(await at(STA + 90, arrival(STA + 60, { train_id: '652O22MG21' })).arrival(RID, hint)).toMatchObject({ state: 'pending' });
  });

  it('uses neither when two trains match by headcode', async () => {
    const s = at(STA + 90, arrival(STA + 60), arrival(STA, { train_id: '722O22MG22' }));
    expect(await s.arrival(RID, hint)).toMatchObject({ state: 'pending', reason: 'two trains match' });
  });

  it('ignores departures, other stations and other calls', async () => {
    const s = at(STA + 90, activation(), arrival(STA, { event_type: 'DEPARTURE' }), arrival(STA, { loc_stanox: '32000' }), arrival(STA, { gbtt_timestamp: ms(STA + 600) }));
    expect(await s.arrival(RID, hint)).toMatchObject({ state: 'pending', reason: 'not arrived yet' });
  });

  it('follows a train that changes id', async () => {
    const s = at(STA + 90, activation(), msg('0007', { revised_train_id: '652O99MG22' }), arrival(STA + 60, { train_id: '652O99MG22' }));
    expect(await s.arrival(RID, hint)).toMatchObject({ state: 'arrived', delaySeconds: 60 });
  });

  it('refuses to answer when the feed has gone quiet', async () => {
    let now = STA + 90;
    const s = new TrustSource({ clock: () => now });
    s.ingest([activation(), arrival(STA + 60)], now);
    now += 300;
    await expect(s.arrival(RID, hint)).rejects.toThrow('no messages for 300 s');
  });

  it('is no fresher than its newest message', async () => {
    const s = new TrustSource({ clock: () => STA + 100 });
    s.ingest([activation(), arrival(STA + 60)], STA + 80);
    expect((await s.arrival(RID, hint)).readAt).toBe(STA + 80);
  });
});

describe('cancellations', () => {
  const cancelled = (canx_type: string) => msg('0002', { canx_type });

  it('reads a train cancelled at its origin as did not happen, unless reinstated or started elsewhere', async () => {
    expect(await at(STA, activation(), cancelled('AT ORIGIN')).arrival(RID, hint)).toMatchObject({ state: 'did-not-happen', reason: 'cancelled at origin' });
    expect(await at(STA, activation(), cancelled('AT ORIGIN'), msg('0005', {})).arrival(RID, hint)).toMatchObject({ state: 'pending' });
    expect(await at(STA, activation(), cancelled('AT ORIGIN'), msg('0006', {})).arrival(RID, hint)).toMatchObject({ state: 'pending' });
  });

  it('gives one cancelled on the way 15 minutes to show it called here first', async () => {
    expect(await at(STA + 60, activation(), cancelled('EN ROUTE')).arrival(RID, hint)).toMatchObject({ state: 'pending' });
    expect(await at(STA + 1000, activation(), cancelled('EN ROUTE')).arrival(RID, hint)).toMatchObject({ state: 'did-not-happen' });
    expect(await at(STA + 1000, activation(), arrival(STA + 60), cancelled('EN ROUTE')).arrival(RID, hint)).toMatchObject({ state: 'arrived' });
  });
});

describe('the backup source', () => {
  const says = (name: string, read: Partial<ArrivalRead> | Error): ArrivalSource => ({
    name,
    arrival: async () => {
      if (read instanceof Error) throw read;
      return { source: name, readAt: 1, ...read } as ArrivalRead;
    },
  });
  const arrived = { state: 'arrived', delaySeconds: 1 } as const;
  const pending = { state: 'pending', reason: 'x' } as const;

  it('is asked only when the first cannot be read, or has nothing 15 minutes on', async () => {
    const ask = async (first: Partial<ArrivalRead> | Error, now: number) => (await new BackedUpSource(says('trust', first), says('relay', arrived), 900, () => now).arrival(RID, hint)).source;
    expect(await ask(arrived, STA + 2000)).toBe('trust');
    expect(await ask(pending, STA + 600)).toBe('trust');
    expect(await ask(pending, STA + 901)).toBe('relay');
    expect(await ask(new Error('down'), STA)).toBe('relay');
  });
});

describe('feed settings', () => {
  it('needs all five', () => {
    const all = { TRUST_BROKER: 'b', TRUST_TOPIC: 't', TRUST_GROUP: 'g', TRUST_USERNAME: 'u', TRUST_PASSWORD: 'p' };
    expect(trustEnv(all)).toEqual({ broker: 'b', topic: 't', group: 'g', username: 'u', password: 'p' });
    expect(trustEnv({ ...all, TRUST_PASSWORD: '' })).toBeNull();
  });
});
