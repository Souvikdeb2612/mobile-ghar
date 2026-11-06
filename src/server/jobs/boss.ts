/** pg-boss: the job queue, kept in Postgres (no Redis). */
import { PgBoss } from "pg-boss";
import { getEnv } from "../env";
import { errorMessage, log } from "../log";

export const QUEUES = {
  dispatch: "dispatch-messages",
  reminders: "schedule-reminders",
  expireVouchers: "expire-vouchers",
  runImport: "run-import",
  housekeeping: "housekeeping",
} as const;

export type QueueName = (typeof QUEUES)[keyof typeof QUEUES];

declare global {
  var __mobileGharBoss: Promise<PgBoss> | undefined;
}

async function createBoss(): Promise<PgBoss> {
  const boss = new PgBoss({ connectionString: getEnv().DATABASE_URL, schema: "pgboss", max: 3 });
  boss.on("error", (err) => log.error("Job queue error", { error: errorMessage(err) }));
  await boss.start();
  // "stately": at most one waiting and one running job, so repeated triggers collapse.
  for (const name of [QUEUES.dispatch, QUEUES.reminders, QUEUES.expireVouchers, QUEUES.housekeeping]) {
    if (!(await boss.getQueue(name))) await boss.createQueue(name, { policy: "stately", retryLimit: 1 });
  }
  if (!(await boss.getQueue(QUEUES.runImport))) {
    await boss.createQueue(QUEUES.runImport, { policy: "standard", retryLimit: 0, expireInSeconds: 3_600 });
  }
  return boss;
}

export function getBoss(): Promise<PgBoss> {
  globalThis.__mobileGharBoss ??= createBoss().catch((err: unknown) => {
    globalThis.__mobileGharBoss = undefined;
    throw err;
  });
  return globalThis.__mobileGharBoss;
}

/** Queues a job. Failures are logged, not thrown: the schedules pick the work up anyway. */
export async function enqueue(name: QueueName, data: object | null = null): Promise<void> {
  try {
    const boss = await getBoss();
    await boss.send(name, data);
  } catch (err) {
    log.error("Could not queue job", { queue: name, error: errorMessage(err) });
  }
}

export const triggerDispatch = () => enqueue(QUEUES.dispatch);
