import Link from "next/link";
import { notFound } from "next/navigation";
import { ActionButton } from "@/components/form";
import { LinkTabs, PageHeader, ProgressSteps } from "@/components/page";
import { Alert } from "@/components/ui/alert";
import { Badge } from "@/components/ui/badge";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { formatDateTime } from "@/lib/dates";
import { plural } from "@/lib/utils";
import { cellText } from "@/lib/import-values";
import { getDb } from "@/server/db";
import { IMPORT_FIELDS, IMPORT_KINDS, autoMap } from "@/server/imports/fields";
import { parseImportFile, type ParsedSheet } from "@/server/imports/parse";
import { getImportJob } from "@/server/imports/run";
import { getImportMapping } from "@/server/settings";
import { requirePermission } from "@/server/session";
import { cancelImportAction, confirmImportAction } from "../actions";
import { AutoRefresh, MappingForm, SheetForm } from "../forms";
import { IMPORT_STATUS, IMPORT_STEPS } from "../status";
import { importFileBytes } from "./file";

export const metadata = { title: "Import" };

const OUTCOMES = ["failed", "updated", "skipped", "new"] as const;
const OUTCOME_LABEL = { new: "New", updated: "Updated", skipped: "Skipped", failed: "Failed" } as const;
const IMPORT_STEP = { uploaded: 1, checked: 2, importing: 3, done: 4, failed: null, cancelled: null } as const;

export default async function ImportPage({ params, searchParams }: PageProps<"/imports/[id]">) {
  await requirePermission("runImports");
  const { id } = await params;
  const sp = await searchParams;
  const db = getDb();
  const job = /^\d+$/.test(id) ? await getImportJob(db, Number(id)) : null;
  if (!job) notFound();
  const [label, tone] = IMPORT_STATUS[job.status];
  const step = IMPORT_STEP[job.status];
  const editable = (job.status === "uploaded" || job.status === "checked") && job.hasFile;

  let samples: Record<string, string[]> = {};
  let register: ParsedSheet["summary"] | null = null;
  let unusedCards = 0;
  let sheetNames: string[] = [];
  let mapping = job.mapping ?? {};
  if (editable) {
    const bytes = await importFileBytes(db, job.id);
    if (bytes) {
      const sheet = await parseImportFile(job.fileName, bytes, job.kind, { name: job.sheetName });
      sheetNames = sheet.sheetNames;
      unusedCards = sheet.unusedCards ?? 0;
      samples = Object.fromEntries(sheet.headers.map((h, i) => [h, sheet.rows.slice(0, 3).map((r) => cellText(r[i] ?? null)).filter(Boolean)]));
      if (sheet.format === "tally-sales-register") register = sheet.summary ?? null;
    }
    if (!job.mapping) mapping = autoMap(job.kind, job.headers, await getImportMapping(db, job.kind));
  }
  const show = OUTCOMES.find((o) => o === sp.show) ?? "failed";
  const reportRows = (job.report?.rows ?? []).filter((r) => r.outcome === show);

  return (
    <div className="space-y-5">
      {job.status === "importing" && <AutoRefresh />}
      <PageHeader
        title={job.fileName}
        back={{ href: "/imports", label: "Imports" }}
        description={
          <span className="flex flex-wrap items-center gap-2">
            {IMPORT_KINDS[job.kind].label}
            {job.sheetName ? ` · sheet “${job.sheetName}”` : ""} · {plural(job.rowCount, "row")} · uploaded by {job.createdByName} {formatDateTime(job.createdAt)}
            <Badge tone={tone}>{label}</Badge>
          </span>
        }
      />
      {step !== null && <ProgressSteps label="Import steps" steps={IMPORT_STEPS} current={step} />}
      {job.status === "failed" && <Alert tone="danger" title="The import stopped">{job.errorMessage}</Alert>}
      {job.status === "importing" && (
        <Alert tone="info" title="Importing…">
          {job.counts ? `${(job.counts.new + job.counts.updated + job.counts.skipped + job.counts.failed).toLocaleString("en-IN")} of ${job.rowCount.toLocaleString("en-IN")} rows done.` : "Starting."} You can leave this page; the import carries on.
        </Alert>
      )}
      {job.status === "done" && <Alert tone="success" title="Import finished">The uploaded file has been deleted. The report below is kept.</Alert>}

      {register && (
        <Alert tone="info" title="Read as a TallyPrime sales register">
          {plural(register.bills, "bill")} with {plural(register.items, "item")}
          {register.skipped ? `, of which ${plural(register.skipped, "bill")} won't be imported (cancelled, or a trade sale with no mobile number)` : ""}. Each item
          is one row below. Mobile numbers and dates of birth are read from the buyer&apos;s address, the brand from the item name, and cash or
          finance from the ledger.
        </Alert>
      )}

      {unusedCards > 0 && (
        <Alert tone="info" title={`${plural(job.rowCount, "card")} given out`}>
          The sheet also lists {plural(unusedCards, "card")} that {unusedCards === 1 ? "hasn't" : "haven't"} been given out. {unusedCards === 1 ? "It isn't" : "They aren't"} imported; staff issue them in the app from now on.
        </Alert>
      )}

      {editable && (
        <Card>
          <CardHeader>
            <div>
              <CardTitle>Match the columns</CardTitle>
              <CardDescription>
                {IMPORT_KINDS[job.kind].description} Your choices are saved for next time.
                {job.status === "checked" && " Run another dry run if you change a column."}
              </CardDescription>
            </div>
          </CardHeader>
          <CardContent className="space-y-5">
            {sheetNames.length > 1 && (
              <div className="space-y-1.5 rounded-lg border p-3">
                <SheetForm id={job.id} sheets={sheetNames} current={job.sheetName} />
                <p className="text-xs text-muted-foreground">
                  This file has {sheetNames.length} sheets with data. Reading another sheet clears the column choices and any dry run.
                </p>
              </div>
            )}
            {/* A new sheet has new columns: start the choices afresh. */}
            <MappingForm key={job.sheetName ?? ""} id={job.id} fields={IMPORT_FIELDS[job.kind]} headers={job.headers} mapping={mapping} samples={samples} />
          </CardContent>
        </Card>
      )}

      {job.counts && (
        <Card>
          <CardHeader>
            <div>
              <CardTitle>{job.status === "checked" || job.status === "cancelled" ? "Dry run" : "Result"}</CardTitle>
              <CardDescription>
                {job.status === "checked"
                  ? `Checked ${formatDateTime(job.checkedAt)}. Nothing has been saved yet.`
                  : job.status === "cancelled"
                    ? `Cancelled ${formatDateTime(job.finishedAt)}. Nothing was imported.`
                    : job.finishedAt
                      ? `Finished ${formatDateTime(job.finishedAt)}.`
                      : null}
              </CardDescription>
            </div>
          </CardHeader>
          <CardContent className="space-y-4">
            <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
              {(["new", "updated", "skipped", "failed"] as const).map((k) => (
                <div key={k} className="rounded-lg bg-muted/60 p-3">
                  <p className="text-sm text-muted-foreground">{OUTCOME_LABEL[k]}</p>
                  <p className={`text-2xl font-semibold ${k === "failed" && job.counts![k] > 0 ? "text-destructive" : "text-primary"}`}>{job.counts![k].toLocaleString("en-IN")}</p>
                </div>
              ))}
            </div>
            {job.report?.ledgers?.length ? (
              <div className="space-y-1.5">
                <p className="text-sm font-semibold">How the Tally ledgers were read</p>
                <ul className="divide-y rounded-lg border text-sm">
                  {job.report.ledgers.map((l) => (
                    <li key={l.ledger} className="flex flex-wrap items-baseline justify-between gap-x-3 gap-y-0.5 px-3 py-2">
                      <span className="min-w-0 break-words font-medium">{l.ledger}</span>
                      <span className={l.reading.startsWith("Not imported") ? "text-destructive" : "text-muted-foreground"}>
                        {l.reading} · {plural(l.rows, "row")}
                      </span>
                    </li>
                  ))}
                </ul>
                <p className="text-xs text-muted-foreground">
                  If a ledger is read wrongly, add it as another name of the right lender in Settings → Lenders and brands, then run the dry run again.
                </p>
              </div>
            ) : null}
            {job.status === "checked" && (
              <div className="flex flex-wrap gap-2">
                <ActionButton action={confirmImportAction} hidden={{ id: job.id }} variant="default" confirm={`Import ${job.rowCount.toLocaleString("en-IN")} rows now? Failed rows are skipped.`}>
                  Import now
                </ActionButton>
                <ActionButton action={cancelImportAction} hidden={{ id: job.id }} variant="ghost">
                  Cancel and delete file
                </ActionButton>
              </div>
            )}
            {job.report && (
              <div>
                <LinkTabs
                  current={show}
                  tabs={OUTCOMES.map((o) => ({ key: o, label: OUTCOME_LABEL[o], href: `/imports/${job.id}?show=${o}`, count: job.report!.rows.filter((r) => r.outcome === o).length }))}
                />
                {reportRows.length === 0 ? (
                  <p className="text-sm text-muted-foreground">No rows here.</p>
                ) : (
                  <ol className="max-h-[32rem] divide-y overflow-y-auto rounded-lg border">
                    {reportRows.slice(0, 1000).map((r, i) => (
                      <li key={`${r.row}-${i}`} className="grid grid-cols-[4.5rem_1fr] gap-2 px-3 py-2 text-sm">
                        <span className="text-muted-foreground">Row {r.row}</span>
                        <span className="min-w-0 break-words">
                          {r.ref && <span className="font-medium">{r.ref} · </span>}
                          {r.reasons.length ? r.reasons.join(" ") : OUTCOME_LABEL[r.outcome]}
                        </span>
                      </li>
                    ))}
                  </ol>
                )}
                {(reportRows.length > 1000 || job.report.truncated) && <p className="mt-2 text-xs text-muted-foreground">Showing the first rows only.</p>}
                {show === "new" && <p className="mt-2 text-xs text-muted-foreground">New rows without notes aren&apos;t listed individually.</p>}
              </div>
            )}
          </CardContent>
        </Card>
      )}
      {!editable && !job.counts && job.status !== "importing" && (
        <p className="text-sm text-muted-foreground">
          Nothing to show. <Link href="/imports" className="underline">Back to imports</Link>
        </p>
      )}
    </div>
  );
}
