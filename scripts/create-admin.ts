/**
 * Creates an admin account from the command line:
 *   npm run create-admin -- --username=owner --name="Shop owner"
 * The password is asked for and never echoed or logged.
 */
import { createInterface } from "node:readline";
import { Writable } from "node:stream";
import { argValue, openScriptDb } from "./_db";
import { SYSTEM_ACTOR } from "@/server/actor";
import { createUser } from "@/server/services/users";

function askHidden(question: string): Promise<string> {
  let muted = false;
  const output = new Writable({
    write(chunk, _enc, cb) {
      if (!muted) process.stdout.write(chunk);
      cb();
    },
  });
  const rl = createInterface({ input: process.stdin, output, terminal: true });
  return new Promise((resolve) => {
    rl.question(question, (answer) => {
      rl.close();
      process.stdout.write("\n");
      resolve(answer);
    });
    muted = true;
  });
}

async function main() {
  const username = argValue("username");
  const name = argValue("name") ?? username;
  if (!username) throw new Error('Usage: npm run create-admin -- --username=owner --name="Shop owner"');
  const password = process.env.ADMIN_PASSWORD ?? (await askHidden("Password (at least 10 characters): "));
  const { db, pool } = openScriptDb();
  await createUser(db, SYSTEM_ACTOR, { name: name!, username, password, role: "admin" });
  console.log(`Admin "${username}" created.`);
  await pool.end();
}

main().catch((err) => {
  console.error(err instanceof Error ? err.message : err);
  process.exit(1);
});
