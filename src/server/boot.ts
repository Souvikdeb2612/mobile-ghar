/**
 * Server start-up: apply migrations (production), create the first admin from
 * BOOTSTRAP_ADMIN_* when there are no users yet, then start background jobs.
 */
import { SYSTEM_ACTOR } from "./actor";
import { getDb, getPool } from "./db";
import { runMigrations } from "./db/migrate";
import { getEnv } from "./env";
import { errorMessage, log } from "./log";
import { countUsers, createUser } from "./services/users";

export async function boot(): Promise<void> {
  const env = getEnv();
  const db = getDb();
  if (env.MIGRATE_ON_START) {
    await runMigrations(db, getPool());
    log.info("Database migrations applied");
  }

  if (env.BOOTSTRAP_ADMIN_USERNAME && env.BOOTSTRAP_ADMIN_PASSWORD && (await countUsers(db)) === 0) {
    await createUser(db, SYSTEM_ACTOR, {
      name: env.BOOTSTRAP_ADMIN_NAME ?? "Admin",
      username: env.BOOTSTRAP_ADMIN_USERNAME,
      password: env.BOOTSTRAP_ADMIN_PASSWORD,
      role: "admin",
    });
    log.warn("Created the first admin account. Remove BOOTSTRAP_ADMIN_PASSWORD from the environment now.", {
      username: env.BOOTSTRAP_ADMIN_USERNAME,
    });
  }

  if (env.RUN_WORKER) {
    try {
      const { releaseTestReminders } = await import("./whatsapp/reminders");
      const { whatsappConfig } = await import("./whatsapp/config");
      const { todayIST } = await import("@/lib/dates");
      await releaseTestReminders(db, whatsappConfig().mode, todayIST());
      const { startWorker, stopWorker } = await import("./jobs/worker");
      await startWorker();
      process.once("SIGTERM", () => void stopWorker());
    } catch (err) {
      log.error("Background jobs failed to start; reminders and sending are paused", { error: errorMessage(err) });
    }
  }
}
