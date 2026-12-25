import { Plus, Search } from "lucide-react";
import Form from "next/form";
import Link from "next/link";
import { PersonAvatar } from "@/components/brand";
import { EmptyState, FilterDisclosure, ListRow, ListTable, PageHeader, Pagination, withParams } from "@/components/page";
import { Badge } from "@/components/ui/badge";
import { Button, buttonVariants } from "@/components/ui/button";
import { Input, Label, NativeSelect } from "@/components/ui/input";
import { customerLabel } from "@/lib/customer-name";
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
    noName: sp.noName === "1" ? "1" : undefined,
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
      nameMissing: params.noName === "1",
      archived: params.archived === "1",
      page: Number(sp.page) || 1,
    }),
  ]);
  const today = todayIST();
  const filterCount = Object.entries(params).filter(([k, v]) => k !== "q" && v).length;
  const filtered = filterCount > 0;

  return (
    <div>
      <PageHeader
        title="Customers"
        description={`${list.total.toLocaleString("en-IN")} ${params.archived ? "archived " : ""}customer${list.total === 1 ? "" : "s"}${filtered || params.q ? " found" : ""}`}
        actions={
          <Link href="/customers/new" className={buttonVariants()}>
            <Plus aria-hidden /> New customer or sale
          </Link>
        }
      />

      <Form action="/customers" key={JSON.stringify(params)} className="panel mb-5" role="search" aria-label="Filter customers">
        <div className="flex flex-wrap items-center gap-2 p-3 sm:p-4">
          <div className="relative min-w-44 flex-1 sm:max-w-md">
            <Label htmlFor="f-q" className="sr-only">Name or mobile</Label>
            <Search className="pointer-events-none absolute top-3.5 left-3 size-4 text-muted-foreground" aria-hidden />
            <Input id="f-q" name="q" type="search" defaultValue={params.q} placeholder="Find by name or mobile" className="pl-9" />
          </div>
          <Button type="submit" variant="outline">Search</Button>
          {(filtered || params.q) && (
            <Link href="/customers" className={buttonVariants({ variant: "ghost" })}>Clear all</Link>
          )}
        </div>
        <FilterDisclosure count={filterCount}>
          <div className="grid gap-3 border-t p-3 sm:grid-cols-2 sm:p-4 xl:grid-cols-4">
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
            <label className="flex items-center gap-2 self-end pb-2 text-sm">
              <input type="checkbox" name="noName" value="1" defaultChecked={params.noName === "1"} className="size-4 accent-[var(--primary)]" />
              Name missing
            </label>
            {can(user.role, "archive") && (
              <label className="flex items-center gap-2 self-end pb-2 text-sm">
                <input type="checkbox" name="archived" value="1" defaultChecked={params.archived === "1"} className="size-4 accent-[var(--primary)]" />
                Show archived only
              </label>
            )}
            <div className="flex items-end">
              <Button type="submit">Apply filters</Button>
            </div>
          </div>
        </FilterDisclosure>
      </Form>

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
              <div className="flex min-w-0 items-center gap-3">
                <PersonAvatar name={c.name} />
                <div className="min-w-0">
                  <p className="font-semibold">
                    {customerLabel(c.name)} {c.optedOutAt && <Badge tone="warning">Opted out</Badge>}
                  </p>
                  <p className="text-sm text-muted-foreground">{formatMobile(c.mobile)}</p>
                </div>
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
              <div className="text-sm text-muted-foreground">
                {c.purchaseCount}<span className="md:hidden"> {c.purchaseCount === 1 ? "purchase" : "purchases"}</span>
              </div>
            </ListRow>
          ))}
        </ListTable>
      )}
      <Pagination page={list.page} pageSize={list.pageSize} total={list.total} href={(p) => withParams("/customers", params, { page: p })} />
    </div>
  );
}
