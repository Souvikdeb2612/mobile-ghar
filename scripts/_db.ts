import "./_env";
import { createDb, setDb } from "@/server/db";
import { getEnv } from "@/server/env";

/** Opens the app database for a script and makes it the app-wide handle. */
export function openScriptDb(url = getEnv().DATABASE_URL) {
  const holder = createDb(url, 5);
  setDb(holder);
  return holder;
}

export function argValue(name: string): string | undefined {
  const prefix = `--${name}=`;
  return process.argv.find((a) => a.startsWith(prefix))?.slice(prefix.length);
}

export const hasFlag = (name: string) => process.argv.includes(`--${name}`);
