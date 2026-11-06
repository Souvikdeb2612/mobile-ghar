import { Badge } from "@/components/ui/badge";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { getDb } from "@/server/db";
import { listEntries, type ListKind } from "@/server/services/reference";
import { requirePermission } from "@/server/session";
import { AddListEntryForm, ListEntryToggle } from "../forms";

export const metadata = { title: "Lenders and brands" };

async function ListCard({ kind, title }: { kind: ListKind; title: string }) {
  const entries = await listEntries(getDb(), kind, { includeInactive: true });
  return (
    <Card>
      <CardHeader>
        <div>
          <CardTitle>{title}</CardTitle>
          <CardDescription>Hidden entries stay on existing records but can&apos;t be chosen for new ones.</CardDescription>
        </div>
      </CardHeader>
      <CardContent className="space-y-4">
        <ul className="divide-y">
          {entries.map((e) => (
            <li key={e.id} className="flex items-center justify-between gap-2 py-1.5 text-sm">
              <span className={e.active ? "" : "text-muted-foreground"}>
                {e.name} {!e.active && <Badge>Hidden</Badge>}
              </span>
              <ListEntryToggle kind={kind} id={e.id} active={e.active} />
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
