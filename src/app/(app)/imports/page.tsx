import { EmptyState, ListRow, ListTable, PageHeader } from "@/components/page";
import { Badge } from "@/components/ui/badge";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { formatDateTime } from "@/lib/dates";
import { getDb } from "@/server/db";
import { IMPORT_KINDS } from "@/server/imports/fields";
import { listImportJobs } from "@/server/imports/run";
import { requirePermission } from "@/server/session";
import { UploadForm } from "./forms";
import { IMPORT_STATUS } from "./status";

export const metadata = { title: "Imports" };

const COLS = "md:grid-cols-[2fr_1.2fr_1fr_1.6fr]";

export default async function ImportsPage() {
  await requirePermission("runImports");
  const jobs = await listImportJobs(getDb());
  return (
    <div className="space-y-5">
      <PageHeader title="Imports" description="Bring in customers, purchases and EMI details from TallyPrime exports or Excel sheets. Nothing is ever written back to Tally." />
      <Card>
        <CardHeader>
          <div>
            <CardTitle>Upload a file</CardTitle>
            <CardDescription>
              Next you match its columns, run a dry run, then confirm. Importing the same file again updates records instead of duplicating them. From
              TallyPrime, upload the sales register (TAX INVOICE Register) as exported, one month per file.
            </CardDescription>
          </div>
        </CardHeader>
        <CardContent>
          <UploadForm kinds={Object.entries(IMPORT_KINDS).map(([value, k]) => ({ value, label: k.label }))} />
        </CardContent>
      </Card>
      <section className="space-y-2">
        <h2 className="text-lg font-semibold">Past imports</h2>
        {jobs.length === 0 ? (
          <EmptyState title="No imports yet" />
        ) : (
          <ListTable head={["File", "Contains", "Rows", "Result"]} columns={COLS}>
            {jobs.map((j) => {
              const [label, tone] = IMPORT_STATUS[j.status];
              return (
                <ListRow key={j.id} href={`/imports/${j.id}`} columns={COLS}>
                  <div className="min-w-0">
                    <p className="truncate font-medium">{j.fileName}</p>
                    <p className="text-xs text-muted-foreground">
                      {j.createdByName} · {formatDateTime(j.createdAt)}
                    </p>
                  </div>
                  <div className="text-sm">{IMPORT_KINDS[j.kind].label}</div>
                  <div className="text-sm">{j.rowCount.toLocaleString("en-IN")}</div>
                  <div className="flex flex-wrap items-center gap-2 text-xs">
                    <Badge tone={tone}>{label}</Badge>
                    {j.counts && (
                      <span className="text-muted-foreground">
                        {j.counts.new} new · {j.counts.updated} updated · {j.counts.skipped} skipped · {j.counts.failed} failed
                      </span>
                    )}
                  </div>
                </ListRow>
              );
            })}
          </ListTable>
        )}
      </section>
    </div>
  );
}
