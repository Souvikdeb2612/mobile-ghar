/** Runs the background jobs without the web server (e.g. `RUN_WORKER=false` on the web process). */
import { openScriptDb } from "./_db";
import { startWorker, stopWorker } from "@/server/jobs/worker";

async function main() {
  openScriptDb();
  await startWorker();
  const stop = async () => {
    await stopWorker();
    process.exit(0);
  };
  process.on("SIGINT", stop);
  process.on("SIGTERM", stop);
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
