import { Badge } from "@/components/ui/badge";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { getDb } from "@/server/db";
import { listEntries, type ListKind } from "@/server/services/reference";
import { requirePermission } from "@/server/session";
import { AddListEntryForm, ListAliasesForm, ListEntryToggle } from "../forms";

export const metadata = { title: "Lenders and brands" };

async function ListCard({ kind, title }: { kind: ListKind; title: string }) {
  const entries = await listEntries(getDb(), kind, { includeInactive: true });
  return (
    <Card>
      <CardHeader>
        <div>
          <CardTitle>{title}</CardTitle>
          <CardDescription>
            Hidden entries stay on existing records but can&apos;t be chosen for new ones. Other names help imports recognise an entry:{" "}
            {kind === "lender" ? "a Tally ledger such as “TVS FINANCE LTD(DEBTOR)”." : "“SM-” at the start of a Samsung item name, say."}
          </CardDescription>
        </div>
      </CardHeader>
      <CardContent className="space-y-4">
        <ul className="divide-y">
          {entries.map((e) => (
            <li key={e.id} className="py-2 text-sm">
              <div className="flex items-center justify-between gap-2">
                <span className={e.active ? "" : "text-muted-foreground"}>
                  {e.name} {!e.active && <Badge>Hidden</Badge>}
                </span>
                <ListEntryToggle kind={kind} id={e.id} active={e.active} />
              </div>
              <ListAliasesForm kind={kind} id={e.id} name={e.name} aliases={e.aliases} />
            </li>
          ))}
        </ul>
        <AddListEntryForm kind={kind} label={kind === "lender" ? "New lender" : "New brand"} />
      </CardContent>
    </Card>
  );
}

export default async function ListsPage() {
  await requirePermission("manageSettings");
  return (
    <div className="grid gap-5 lg:grid-cols-2">
      <ListCard kind="lender" title="Lenders (finance companies)" />
      <ListCard kind="brand" title="Brands" />
    </div>
  );
}
