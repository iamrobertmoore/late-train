// Connects a TrustSource to the feed. The topic keeps about two hours of messages. Offsets
// are never committed, so each start takes in those two hours first (about 20 seconds).
//
// One reader at a time: the subscription has a single consumer group and the topic a single
// busy partition, so a second reader would take the feed away from the first.
import { Kafka, logLevel, type Consumer } from 'kafkajs';
import { TrustSource, type TrustMessage } from './trust.ts';

export interface TrustEnv {
  broker: string;
  topic: string;
  group: string;
  username: string;
  password: string;
}

/** The feed settings from TRUST_* variables, or null when any is missing. */
export function trustEnv(env: Record<string, string | undefined>): TrustEnv | null {
  const { TRUST_BROKER: broker, TRUST_TOPIC: topic, TRUST_GROUP: group, TRUST_USERNAME: username, TRUST_PASSWORD: password } = env;
  return broker && topic && group && username && password ? { broker, topic, group, username, password } : null;
}

export interface TrustStream {
  source: TrustSource;
  close(): Promise<void>;
}

export function openTrust(e: TrustEnv, opts: { log?: (line: string) => void; readyMs?: number } = {}): TrustStream {
  const log = opts.log ?? (() => {});
  const kafka = new Kafka({
    clientId: 'late-train',
    brokers: [e.broker],
    ssl: true,
    sasl: { mechanism: 'plain', username: e.username, password: e.password },
    logLevel: logLevel.NOTHING,
    connectionTimeout: 10_000,
  });
  let consumer: Consumer | undefined;
  let closed = false;
  let caughtUp = () => {};
  const history = new Promise<void>((r) => (caughtUp = r));
  const ready = () => Promise.race([history, new Promise<void>((r) => setTimeout(r, opts.readyMs ?? 60_000).unref())]);
  const source = new TrustSource({ ready });

  const connect = async () => {
    const admin = kafka.admin();
    await admin.connect();
    const ends = new Map((await admin.fetchTopicOffsets(e.topic)).filter((o) => o.high !== o.low).map((o) => [o.partition, Number(o.high)]));
    await admin.disconnect();
    if (!ends.size) caughtUp();
    const c = kafka.consumer({ groupId: e.group, maxBytesPerPartition: 8_000_000 });
    consumer = c;
    c.on(c.events.CRASH, ({ payload }) => {
      log(`trust: feed dropped: ${payload.error.message.slice(0, 120)}`);
      if (!payload.restart) again();
    });
    await c.connect();
    await c.subscribe({ topic: e.topic, fromBeginning: true });
    let n = 0;
    await c.run({
      autoCommit: false,
      eachMessage: async ({ partition, message }) => {
        try {
          source.ingest(JSON.parse(message.value?.toString() ?? '[]') as TrustMessage[], Math.floor(Number(message.timestamp) / 1000));
        } catch {
          // One unreadable message is not a reason to stop reading.
        }
        if (++n % 2000 === 0) source.prune();
        const end = ends.get(partition);
        if (end !== undefined && Number(message.offset) >= end - 1) {
          ends.delete(partition);
          if (!ends.size) {
            log(`trust: caught up after ${n} messages`);
            caughtUp();
          }
        }
      },
    });
  };
  const again = () => {
    if (!closed) setTimeout(start, 30_000).unref();
  };
  const start = () => {
    connect().catch((err: Error) => {
      log(`trust: cannot connect: ${err.message.slice(0, 120)}`);
      again();
    });
  };
  start();
  return {
    source,
    close: async () => {
      closed = true;
      await consumer?.disconnect().catch(() => {});
    },
  };
}
