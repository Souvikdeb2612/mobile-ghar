import { eq } from "drizzle-orm";
import type { DbOrTx } from "@/server/db";
import { importJobs } from "@/server/db/schema";

/** The uploaded file, while it is still kept. */
export async function importFileBytes(db: DbOrTx, id: number): Promise<Buffer | null> {
  const [row] = await db.select({ data: importJobs.fileData }).from(importJobs).where(eq(importJobs.id, id));
  return row?.data ?? null;
}
