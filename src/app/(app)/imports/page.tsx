import Link from "next/link";
import { buttonVariants } from "@/components/ui/button";
import { EmptyState, ListRow, ListTable, PageHeader, ProgressSteps } from "@/components/page";
import { Badge } from "@/components/ui/badge";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { formatDateTime } from "@/lib/dates";
import { getDb } from "@/server/db";
import { IMPORT_KINDS } from "@/server/imports/fields";
import { listImportJobs } from "@/server/imports/run";
import { requirePermission } from "@/server/session";
import { UploadForm } from "./forms";
import { IMPORT_STATUS, IMPORT_STEPS } from "./status";

export const metadata = { title: "Imports" };

const COLS = "md:grid-cols-[2fr_1.2fr_1fr_1.6fr]";

export default async function ImportsPage() {
  await requirePermission("runImports");
  const jobs = await listImportJobs(getDb());
  return (
    <div className="space-y-5">
      <PageHeader title="Imports" actions={<Link href="/imports/tally" className={buttonVariants({ variant: "outline" })}>Tally sync</Link>} description="Import customers, purchases, EMI details and VIP cards from TallyPrime exports or your shop’s spreadsheets." />
      <ProgressSteps label="Import steps" steps={IMPORT_STEPS} current={0} />
      <Card>
        <CardHeader>
          <div>
            <CardTitle>Upload a file</CardTitle>
            <CardDescription>
              For TallyPrime, use the exported TAX INVOICE Register, one month per file. Uploading the same records again updates them.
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
                  <div className="text-sm">{j.rowCount.toLocaleString("en-IN")}<span className="md:hidden"> rows</span></div>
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
