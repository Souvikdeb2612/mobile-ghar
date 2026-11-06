import { argValue, openScriptDb } from "./_db";
import { runMigrations } from "@/server/db/migrate";

async function main() {
  const url = argValue("url");
  const { db, pool } = openScriptDb(url);
  await runMigrations(db, pool);
  console.log("Migrations applied.");
  await pool.end();
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
