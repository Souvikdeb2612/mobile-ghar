import { refresh, transaction } from "../care/core";
/** Registers job handlers and schedules (times are Asia/Kolkata). */
import { SHOP_TIME_ZONE } from "@/lib/dates";
import { getDb } from "../db";
import { cleanupAbandonedImports, executeImportJob, importsToResume } from "../imports/run";
import { errorMessage, log } from "../log";
import { pruneLoginAttempts } from "../login-limit";
import { expireVouchers } from "../services/vouchers";
import { dispatchMessages } from "../whatsapp/dispatcher";
import { scheduleReminders } from "../whatsapp/reminders";
import { enqueue, getBoss, QUEUES } from "./boss";

declare global {
  var __mobileGharWorker: boolean | undefined;
}

export async function startWorker(): Promise<void> {
  if (globalThis.__mobileGharWorker) return;
  globalThis.__mobileGharWorker = true;
  const boss = await getBoss();
  const db = getDb();
  const tz = SHOP_TIME_ZONE;

  await boss.work(QUEUES.dispatch, { pollingIntervalSeconds: 5 }, async () => {
    await dispatchMessages(db);
  });
  await boss.work(QUEUES.reminders, { pollingIntervalSeconds: 30 }, async () => {
    const run = await scheduleReminders(db);
    await transaction(refresh);
    if (run.first || run.second) await enqueue(QUEUES.dispatch);
  });
  await boss.work(QUEUES.expireVouchers, { pollingIntervalSeconds: 60 }, async () => {
    const n = await expireVouchers(db);
    if (n) log.info("Vouchers expired", { count: n });
  });
  await boss.work<{ importId: number }>(QUEUES.runImport, { pollingIntervalSeconds: 5 }, async (jobs) => {
    for (const job of jobs) await executeImportJob(db, job.data.importId);
  });
  await boss.work(QUEUES.housekeeping, { pollingIntervalSeconds: 60 }, async () => {
    await pruneLoginAttempts(db);
    const n = await cleanupAbandonedImports(db);
    if (n) log.info("Abandoned imports cleaned up", { count: n });
  });

  await boss.schedule(QUEUES.dispatch, "* * * * *", null, { tz });
  await boss.schedule(QUEUES.reminders, "*/15 * * * *", null, { tz });
  await boss.schedule(QUEUES.expireVouchers, "5 0 * * *", null, { tz, missed: "once" });
  await boss.schedule(QUEUES.housekeeping, "30 3 * * *", null, { tz, missed: "once" });

  // Imports interrupted by a restart run again; re-importing is safe.
  for (const importId of await importsToResume(db)) await enqueue(QUEUES.runImport, { importId });
  // Catch up on anything due since the last run.
  await enqueue(QUEUES.expireVouchers);
  await enqueue(QUEUES.reminders);
  log.info("Background jobs started");
}

export async function stopWorker(): Promise<void> {
  if (!globalThis.__mobileGharBoss) return;
  try {
    const boss = await globalThis.__mobileGharBoss;
    await boss.stop({ graceful: true, timeout: 20_000 });
  } catch (err) {
    log.error("Stopping jobs failed", { error: errorMessage(err) });
  }
}
