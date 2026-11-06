import { Plus } from "lucide-react";
import Link from "next/link";
import { EmptyState, ListRow, ListTable, PageHeader, Pagination, withParams } from "@/components/page";
import { Badge } from "@/components/ui/badge";
import { Button, buttonVariants } from "@/components/ui/button";
import { Input, Label, NativeSelect } from "@/components/ui/input";
import { formatPlainDate, isPlainDate, todayIST } from "@/lib/dates";
import { can } from "@/lib/permissions";
import { formatMobile } from "@/lib/phone";
import { getDb } from "@/server/db";
import { listCustomers } from "@/server/services/customers";
import { listEntries } from "@/server/services/reference";
import { requirePermission } from "@/server/session";

export const metadata = { title: "Customers" };

const COLS = "md:grid-cols-[2fr_1.4fr_1.6fr_1fr]";
const str = (v: string | string[] | undefined) => (typeof v === "string" && v.trim() ? v.trim() : undefined);
const id = (v: string | string[] | undefined) => (str(v) && /^\d+$/.test(str(v)!) ? Number(v) : undefined);
const date = (v: string | string[] | undefined) => (str(v) && isPlainDate(str(v)!) ? str(v) : undefined);

export default async function CustomersPage({ searchParams }: PageProps<"/customers">) {
  const user = await requirePermission("view");
  const sp = await searchParams;
  const params = {
    q: str(sp.q),
    brand: str(sp.brand),
    lender: str(sp.lender),
    payment: str(sp.payment),
    from: date(sp.from),
    to: date(sp.to),
    dueFrom: date(sp.dueFrom),
    dueTo: date(sp.dueTo),
    archived: can(user.role, "archive") && sp.archived === "1" ? "1" : undefined,
  };
  const db = getDb();
  const [brands, lenders, list] = await Promise.all([
    listEntries(db, "brand", { includeInactive: true }),
    listEntries(db, "lender", { includeInactive: true }),
    listCustomers(db, {
      q: params.q,
      brandId: id(params.brand),
      lenderId: id(params.lender),
      paymentType: params.payment === "cash" || params.payment === "finance" ? params.payment : undefined,
      purchasedFrom: params.from,
      purchasedTo: params.to,
      dueFrom: params.dueFrom,
      dueTo: params.dueTo,
      archived: params.archived === "1",
      page: Number(sp.page) || 1,
    }),
  ]);
  const today = todayIST();
  const filtered = Object.entries(params).some(([k, v]) => k !== "q" && v);

  return (
    <div>
      <PageHeader
        title="Customers"
        description={`${list.total.toLocaleString("en-IN")} ${params.archived ? "archived " : ""}customer${list.total === 1 ? "" : "s"}${filtered || params.q ? " match" : ""}`}
        actions={
          <Link href="/customers/new" className={buttonVariants()}>
            <Plus aria-hidden /> New customer or sale
          </Link>
        }
      />

      <form className="mb-4 space-y-3 rounded-xl border bg-card p-4" role="search" aria-label="Filter customers">
        <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
          <div className="space-y-1.5 sm:col-span-2">
            <Label htmlFor="f-q">Name or mobile</Label>
            <Input id="f-q" name="q" defaultValue={params.q} placeholder="Part of a name or number" />
          </div>
          <div className="space-y-1.5">
            <Label htmlFor="f-brand">Brand</Label>
            <NativeSelect id="f-brand" name="brand" defaultValue={params.brand ?? ""}>
              <option value="">Any brand</option>
              {brands.map((b) => (
                <option key={b.id} value={b.id}>
                  {b.name}
                </option>
              ))}
            </NativeSelect>
          </div>
          <div className="space-y-1.5">
            <Label htmlFor="f-lender">Lender</Label>
            <NativeSelect id="f-lender" name="lender" defaultValue={params.lender ?? ""}>
              <option value="">Any lender</option>
              {lenders.map((l) => (
                <option key={l.id} value={l.id}>
                  {l.name}
                </option>
              ))}
            </NativeSelect>
          </div>
          <div className="space-y-1.5">
            <Label htmlFor="f-payment">Cash or finance</Label>
            <NativeSelect id="f-payment" name="payment" defaultValue={params.payment ?? ""}>
              <option value="">Either</option>
              <option value="cash">Cash</option>
              <option value="finance">Finance</option>
            </NativeSelect>
          </div>
          <div className="space-y-1.5">
            <Label htmlFor="f-from">Bought from</Label>
            <Input id="f-from" type="date" name="from" defaultValue={params.from} />
          </div>
          <div className="space-y-1.5">
            <Label htmlFor="f-to">Bought to</Label>
            <Input id="f-to" type="date" name="to" defaultValue={params.to} />
          </div>
          <div className="space-y-1.5">
            <Label htmlFor="f-due-from">EMI due from</Label>
            <Input id="f-due-from" type="date" name="dueFrom" defaultValue={params.dueFrom} />
          </div>
          <div className="space-y-1.5">
            <Label htmlFor="f-due-to">EMI due to</Label>
            <Input id="f-due-to" type="date" name="dueTo" defaultValue={params.dueTo} />
          </div>
          {can(user.role, "archive") && (
            <label className="flex items-center gap-2 self-end pb-2 text-sm">
              <input type="checkbox" name="archived" value="1" defaultChecked={params.archived === "1"} className="size-4 accent-[var(--primary)]" />
              Show archived only
            </label>
          )}
        </div>
        <div className="flex gap-2">
          <Button type="submit">Apply filters</Button>
          {(filtered || params.q) && (
            <Link href="/customers" className={buttonVariants({ variant: "ghost" })}>
              Clear
            </Link>
          )}
        </div>
      </form>

      {list.rows.length === 0 ? (
        <EmptyState
          title={filtered || params.q ? "No customers match these filters" : "No customers yet"}
          action={
            !(filtered || params.q) && (
              <Link href="/customers/new" className={buttonVariants()}>
                Add the first customer
              </Link>
            )
          }
        >
          {filtered || params.q ? "Try removing a filter." : "Add customers one by one, or ask the admin to import them from Tally or Excel."}
        </EmptyState>
      ) : (
        <ListTable head={["Customer", "Latest phone", "EMI", "Purchases"]} columns={COLS}>
          {list.rows.map((c) => (
            <ListRow key={c.id} href={`/customers/${c.id}`} columns={COLS}>
              <div className="min-w-0">
                <p className="truncate font-medium">
                  {c.name} {c.optedOutAt && <Badge tone="warning">Opted out</Badge>}
                </p>
                <p className="text-sm text-muted-foreground">{formatMobile(c.mobile)}</p>
              </div>
              <div className="text-sm">
                {c.latestPhone || <span className="text-muted-foreground">—</span>}
                {c.latestPurchaseDate && <span className="block text-xs text-muted-foreground">{formatPlainDate(c.latestPurchaseDate)}</span>}
              </div>
              <div className="text-sm">
                {c.nextDueDate ? (
                  <span className={c.nextDueDate < today ? "font-medium text-destructive" : ""}>
                    {c.nextDueDate < today ? "Overdue since " : "Next due "}
                    {formatPlainDate(c.nextDueDate)}
                  </span>
                ) : (
                  <span className="text-muted-foreground">No active EMI</span>
                )}
              </div>
              <div className="text-sm text-muted-foreground">{c.purchaseCount}</div>
            </ListRow>
          ))}
        </ListTable>
      )}
      <Pagination page={list.page} pageSize={list.pageSize} total={list.total} href={(p) => withParams("/customers", params, { page: p })} />
    </div>
  );
}
