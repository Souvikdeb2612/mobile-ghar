/**
 * Import jobs (SPEC §3.8): upload, map columns, dry run, confirm, import.
 * Each import is recorded with file name, user, time and counts. The uploaded
 * file is kept only until the import finishes or is cancelled.
 */
import { and, desc, eq, inArray, lt, sql } from "drizzle-orm";
import { assertCan, SYSTEM_ACTOR, type Actor } from "../actor";
import { audit, auditMany } from "../audit";
import type { Db, DbOrTx } from "../db";
import { importJobs, users, type ImportCounts, type ImportReport } from "../db/schema";
import { NotFoundError, UserError } from "../errors";
import { errorMessage, log } from "../log";
import { saveImportMapping } from "../settings";
import { IMPORT_KINDS, mappingProblems, type ImportKind } from "./fields";
import { parseImportFile } from "./parse";
import { dryRunImport, executeImport } from "./process";
import { dryRunVipCards, executeVipCards } from "./vip-cards";

const jobColumns = {
  id: importJobs.id,
  kind: importJobs.kind,
  fileName: importJobs.fileName,
  fileSize: importJobs.fileSize,
  sheetName: importJobs.sheetName,
  headers: importJobs.headers,
  rowCount: importJobs.rowCount,
  mapping: importJobs.mapping,
  status: importJobs.status,
  counts: importJobs.counts,
  report: importJobs.report,
  errorMessage: importJobs.errorMessage,
  createdAt: importJobs.createdAt,
  checkedAt: importJobs.checkedAt,
  startedAt: importJobs.startedAt,
  finishedAt: importJobs.finishedAt,
  createdByName: users.name,
  hasFile: sql<boolean>`${importJobs.fileData} is not null`,
};

export async function listImportJobs(db: DbOrTx) {
  // Leaves out the report and the file, which can be large.
  const { report: _report, hasFile: _hasFile, ...listColumns } = jobColumns;
  const rows = await db
    .select(listColumns)
    .from(importJobs)
    .innerJoin(users, eq(users.id, importJobs.createdBy))
    .orderBy(desc(importJobs.createdAt))
    .limit(50);
  return rows;
}

export async function getImportJob(db: DbOrTx, id: number) {
  const [row] = await db
    .select(jobColumns)
    .from(importJobs)
    .innerJoin(users, eq(users.id, importJobs.createdBy))
    .where(eq(importJobs.id, id));
  return row ?? null;
}

export async function createImportJob(
  db: Db,
  actor: Actor,
  input: { kind: ImportKind; fileName: string; data: Buffer },
): Promise<number> {
  assertCan(actor, "runImports");
  if (!(input.kind in IMPORT_KINDS)) throw new UserError("Choose what the file contains.");
  const sheet = await parseImportFile(input.fileName, input.data, input.kind);
  if (sheet.rows.length === 0) throw new UserError("The file has a header row but no data.");
  return db.transaction(async (tx) => {
    const [row] = await tx
      .insert(importJobs)
      .values({
        kind: input.kind,
        fileName: input.fileName.slice(0, 200),
        fileSize: input.data.byteLength,
        fileData: input.data,
        sheetName: sheet.sheetName,
        headers: sheet.headers,
        rowCount: sheet.rows.length,
        status: "uploaded",
        createdBy: actor.id!,
      })
      .returning({ id: importJobs.id });
    await audit(tx, actor, {
      action: "import.uploaded",
      entity: "import",
      entityId: row!.id,
      after: { fileName: input.fileName, kind: input.kind, rows: sheet.rows.length, ...(sheet.sheetName !== null ? { sheet: sheet.sheetName } : {}) },
    });
    return row!.id;
  });
}

async function loadFile(db: DbOrTx, id: number) {
  const [job] = await db.select().from(importJobs).where(eq(importJobs.id, id));
  if (!job) throw new NotFoundError("That import doesn't exist.");
  return job;
}

/** Keeps the report to a size that's comfortable to store and show. */
function compactReport({ rows, ledgers }: { rows: ImportReport["rows"]; ledgers: ImportReport["ledgers"] }): ImportReport {
  const LIMIT = 20_000;
  const interesting = rows.filter((r) => r.outcome !== "new" || r.reasons.length > 0);
  const ordered = [...interesting.filter((r) => r.outcome === "failed"), ...interesting.filter((r) => r.outcome !== "failed")];
  return {
    rows: ordered.slice(0, LIMIT).sort((a, b) => a.row - b.row),
    truncated: ordered.length > LIMIT,
    ...(ledgers?.length ? { ledgers } : {}),
  };
}

export async function runDryRun(db: Db, actor: Actor, id: number, mapping: Record<string, string>): Promise<void> {
  assertCan(actor, "runImports");
  const job = await loadFile(db, id);
  if (job.status !== "uploaded" && job.status !== "checked") throw new UserError("This import has already run.");
  if (!job.fileData) throw new UserError("The file for this import has been deleted. Upload it again.");
  const clean = Object.fromEntries(Object.entries(mapping).filter(([, h]) => h));
  const problems = mappingProblems(job.kind, clean, job.headers);
  if (problems.length) throw new UserError(problems[0]!);

  const sheet = await parseImportFile(job.fileName, job.fileData, job.kind, { name: job.sheetName });
  const result = job.kind === "vip_cards" ? await dryRunVipCards(db, sheet, clean) : await dryRunImport(db, job.kind, sheet, clean);
  await db.transaction(async (tx) => {
    // The admin may have chosen another sheet, or confirmed or cancelled the import, while this ran.
    const [current] = await tx.select({ status: importJobs.status, sheetName: importJobs.sheetName }).from(importJobs).where(eq(importJobs.id, id)).for("update");
    if ((current?.status !== "uploaded" && current?.status !== "checked") || current.sheetName !== job.sheetName) {
      throw new UserError("This import changed while the dry run was running. Reload the page.");
    }
    await tx
      .update(importJobs)
      .set({ mapping: clean, status: "checked", counts: result.counts, report: compactReport(result), checkedAt: new Date() })
      .where(eq(importJobs.id, id));
    await saveImportMapping(tx, actor, job.kind, clean);
  });
}

/** Reads another sheet of the uploaded workbook; the columns are matched again. */
export async function changeImportSheet(db: Db, actor: Actor, id: number, sheetName: string): Promise<void> {
  assertCan(actor, "runImports");
  const job = await loadFile(db, id);
  if (job.status !== "uploaded" && job.status !== "checked") throw new UserError("This import has already run.");
  if (!job.fileData) throw new UserError("The file for this import has been deleted. Upload it again.");
  if (sheetName === job.sheetName) return;
  const sheet = await parseImportFile(job.fileName, job.fileData, job.kind, { name: sheetName });
  if (sheet.rows.length === 0) throw new UserError(`Sheet "${sheetName}" has a header row but no data.`);
  await db.transaction(async (tx) => {
    const [current] = await tx.select({ status: importJobs.status }).from(importJobs).where(eq(importJobs.id, id)).for("update");
    if (current?.status !== "uploaded" && current?.status !== "checked") throw new UserError("This import has already run.");
    await tx
      .update(importJobs)
      .set({ sheetName: sheet.sheetName, headers: sheet.headers, rowCount: sheet.rows.length, status: "uploaded", mapping: null, counts: null, report: null, checkedAt: null })
      .where(eq(importJobs.id, id));
    await audit(tx, actor, {
      action: "import.sheet_chosen",
      entity: "import",
      entityId: id,
      before: { sheet: job.sheetName },
      after: { fileName: job.fileName, sheet: sheet.sheetName, rows: sheet.rows.length },
    });
  });
}

export async function confirmImport(db: Db, actor: Actor, id: number): Promise<void> {
  assertCan(actor, "runImports");
  await db.transaction(async (tx) => {
    const [job] = await tx.select({ status: importJobs.status, fileName: importJobs.fileName, counts: importJobs.counts }).from(importJobs).where(eq(importJobs.id, id)).for("update");
    if (!job) throw new NotFoundError();
    if (job.status !== "checked") throw new UserError("Run the dry run first.");
    await tx.update(importJobs).set({ status: "importing", startedAt: new Date(), createdBy: actor.id! }).where(eq(importJobs.id, id));
    await audit(tx, actor, { action: "import.started", entity: "import", entityId: id, after: { fileName: job.fileName, dryRun: job.counts } });
  });
}

export async function cancelImport(db: Db, actor: Actor, id: number): Promise<void> {
  assertCan(actor, "runImports");
  await db.transaction(async (tx) => {
    const [job] = await tx.select({ status: importJobs.status, fileName: importJobs.fileName }).from(importJobs).where(eq(importJobs.id, id)).for("update");
    if (!job) throw new NotFoundError();
    if (job.status !== "uploaded" && job.status !== "checked") throw new UserError("This import can't be cancelled now.");
    await tx.update(importJobs).set({ status: "cancelled", fileData: null, finishedAt: new Date() }).where(eq(importJobs.id, id));
    await audit(tx, actor, { action: "import.cancelled", entity: "import", entityId: id, after: { fileName: job.fileName } });
  });
}

/** Background job: runs a confirmed import as the admin who confirmed it. */
export async function executeImportJob(db: Db, id: number): Promise<void> {
  const job = await loadFile(db, id);
  if (job.status !== "importing") return;
  const [user] = await db.select().from(users).where(eq(users.id, job.createdBy));
  const actor: Actor | null = user && user.active && user.role === "admin" ? { id: user.id, role: "admin", name: user.name } : null;
  try {
    if (!actor) throw new UserError("The admin who started this import can no longer run imports.");
    if (!job.fileData || !job.mapping) throw new UserError("The file or column mapping is missing.");
    const sheet = await parseImportFile(job.fileName, job.fileData, job.kind, { name: job.sheetName });
    const onProgress = async (_done: number, counts: ImportCounts) => {
      await db.update(importJobs).set({ counts }).where(eq(importJobs.id, id));
    };
    const result =
      job.kind === "vip_cards"
        ? await executeVipCards(db, actor, id, sheet, job.mapping, onProgress)
        : await executeImport(db, actor, id, job.kind, sheet, job.mapping, onProgress);
    await db.transaction(async (tx) => {
      await tx
        .update(importJobs)
        .set({ status: "done", counts: result.counts, report: compactReport(result), fileData: null, finishedAt: new Date() })
        .where(eq(importJobs.id, id));
      await audit(tx, actor, { action: "import.finished", entity: "import", entityId: id, after: { fileName: job.fileName, ...result.counts } });
    });
  } catch (err) {
    const message = err instanceof UserError ? err.message : "The import stopped because of an unexpected error. Nothing after the last saved batch was imported.";
    log.error("Import failed", { importId: id, error: errorMessage(err) });
    await db.transaction(async (tx) => {
      await tx.update(importJobs).set({ status: "failed", errorMessage: message, fileData: null, finishedAt: new Date() }).where(eq(importJobs.id, id));
      await audit(tx, actor ?? SYSTEM_ACTOR, { action: "import.failed", entity: "import", entityId: id, after: { fileName: job.fileName, reason: message } });
    });
  }
}

/** Housekeeping: abandoned uploads are cancelled and their files deleted after a day. */
export async function cleanupAbandonedImports(db: Db, now = new Date()): Promise<number> {
  const cutoff = new Date(now.getTime() - 24 * 3_600_000);
  return db.transaction(async (tx) => {
    const rows = await tx
      .update(importJobs)
      .set({ status: "cancelled", fileData: null, finishedAt: now })
      .where(and(inArray(importJobs.status, ["uploaded", "checked"]), lt(importJobs.createdAt, cutoff)))
      .returning({ id: importJobs.id, fileName: importJobs.fileName });
    await auditMany(
      tx,
      SYSTEM_ACTOR,
      rows.map((r) => ({ action: "import.cancelled", entity: "import", entityId: r.id, after: { fileName: r.fileName, reason: "Not imported within a day; file deleted" } })),
    );
    return rows.length;
  });
}

/** Imports still marked as running after a restart are picked up again. */
export async function importsToResume(db: DbOrTx): Promise<number[]> {
  const rows = await db.select({ id: importJobs.id }).from(importJobs).where(eq(importJobs.status, "importing"));
  return rows.map((r) => r.id);
}
