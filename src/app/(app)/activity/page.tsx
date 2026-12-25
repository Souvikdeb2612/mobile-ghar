import Link from "next/link";
import { EmptyState, PageHeader, Pagination, withParams } from "@/components/page";
import { MessageStatus } from "@/components/status";
import { Button, buttonVariants } from "@/components/ui/button";
import { Input, Label, NativeSelect } from "@/components/ui/input";
import { describeAction, FIELD_LABELS } from "@/lib/activity-labels";
import { customerLabel } from "@/lib/customer-name";
import { formatDateTime, formatPlainDate, isPlainDate } from "@/lib/dates";
import { formatPaise } from "@/lib/money";
import { normaliseMobile } from "@/lib/phone";
import { getDb } from "@/server/db";
import { EVENT_TYPES, listActivity, type EventType } from "@/server/services/activity";
import { findCustomerByMobile, getCustomer } from "@/server/services/customers";
import { userNames } from "@/server/services/users";
import { requirePermission } from "@/server/session";

export const metadata = { title: "Activity" };

function show(key: string, value: unknown): string {
  if (value === null || value === undefined || value === "") return "—";
  if (typeof value === "boolean") return value ? "Yes" : "No";
  if (typeof value === "number" && /Paise$/.test(key)) return formatPaise(value);
  if (typeof value === "string" && /^\d{4}-\d{2}-\d{2}T/.test(value)) return formatDateTime(value);
  if (typeof value === "string" && isPlainDate(value)) return formatPlainDate(value);
  if (typeof value === "object") return JSON.stringify(value);
  return String(value);
}

function Changes({ before, after }: { before: unknown; after: unknown }) {
  const b = (before ?? {}) as Record<string, unknown>;
  const a = (after ?? {}) as Record<string, unknown>;
  const keys = [...new Set([...Object.keys(a), ...Object.keys(b)])].filter((k) => k !== "importId" && k !== "tallySourceId");
  if (keys.length === 0) return null;
  const isCreate = Object.keys(b).length === 0;
  return (
    <dl className="mt-1 grid gap-x-3 gap-y-0.5 text-xs sm:grid-cols-[auto_1fr]">
      {keys.slice(0, 14).map((k) => (
        <div key={k} className="contents">
          <dt className="text-muted-foreground">{FIELD_LABELS[k] ?? k}</dt>
          <dd className="break-words">
            {isCreate || !(k in b) ? (
              show(k, a[k])
            ) : (
              <>
                <span className="text-muted-foreground line-through decoration-muted-foreground/50">{show(k, b[k])}</span> → {show(k, a[k])}
              </>
            )}
          </dd>
        </div>
      ))}
    </dl>
  );
}

export default async function ActivityPage({ searchParams }: PageProps<"/activity">) {
  await requirePermission("viewActivity");
  const sp = await searchParams;
  const s = (v: unknown) => (typeof v === "string" && v.trim() ? v.trim() : undefined);
  const db = getDb();
  let customerId = s(sp.customer) && /^\d+$/.test(s(sp.customer)!) ? Number(sp.customer) : undefined;
  const mobile = s(sp.mobile) ? normaliseMobile(s(sp.mobile)) : null;
  if (!customerId && mobile) customerId = (await findCustomerByMobile(db, mobile))?.id;
  const type = s(sp.type) && s(sp.type)! in EVENT_TYPES ? (s(sp.type) as EventType) : undefined;
  const params = {
    from: s(sp.from) && isPlainDate(s(sp.from)) ? s(sp.from) : undefined,
    to: s(sp.to) && isPlainDate(s(sp.to)) ? s(sp.to) : undefined,
    user: s(sp.user),
    customer: customerId ? String(customerId) : undefined,
    type,
  };
  const [users, customer, list] = await Promise.all([
    userNames(db),
    customerId ? getCustomer(db, customerId) : null,
    listActivity(db, { from: params.from, to: params.to, actorId: params.user, customerId, type, page: Number(sp.page) || 1 }),
  ]);

  return (
    <div>
      <PageHeader title="Activity" description="Everything changed in the app, newest first. Entries can't be edited or deleted." />
      <form className="panel mb-4 grid gap-3 p-4 sm:grid-cols-2 xl:grid-cols-[1fr_1fr_1.2fr_1.2fr_1.2fr_auto]" aria-label="Filter activity">
        <div className="space-y-1.5">
          <Label htmlFor="a-from">From</Label>
          <Input id="a-from" type="date" name="from" defaultValue={params.from} />
        </div>
        <div className="space-y-1.5">
          <Label htmlFor="a-to">To</Label>
          <Input id="a-to" type="date" name="to" defaultValue={params.to} />
        </div>
        <div className="space-y-1.5">
          <Label htmlFor="a-user">User</Label>
          <NativeSelect id="a-user" name="user" defaultValue={params.user ?? ""}>
            <option value="">Anyone</option>
            <option value="system">System (automatic)</option>
            {users.map((u) => (
              <option key={u.id} value={u.id}>
                {u.name}
              </option>
            ))}
          </NativeSelect>
        </div>
        <div className="space-y-1.5">
          <Label htmlFor="a-mobile">Customer mobile</Label>
          <Input id="a-mobile" name="mobile" type="tel" defaultValue={customer ? customer.mobile.slice(3) : (s(sp.mobile) ?? "")} />
        </div>
        <div className="space-y-1.5">
          <Label htmlFor="a-type">Event type</Label>
          <NativeSelect id="a-type" name="type" defaultValue={type ?? ""}>
            <option value="">All events</option>
            {Object.entries(EVENT_TYPES).map(([k, label]) => (
              <option key={k} value={k}>
                {label}
              </option>
            ))}
          </NativeSelect>
        </div>
        <div className="flex items-end gap-2">
          <Button type="submit">Filter</Button>
          <Link href="/activity" className={buttonVariants({ variant: "ghost" })}>
            Clear
          </Link>
        </div>
      </form>
      {customer && (
        <p className="mb-2 text-sm">
          Showing activity for{" "}
          <Link href={`/customers/${customer.id}`} className="font-medium underline">
            {customerLabel(customer.name)}
          </Link>
        </p>
      )}
      {mobile === null && s(sp.mobile) && <p className="mb-2 text-sm text-destructive">That isn&apos;t a valid mobile number.</p>}
      {mobile && !customerId && <p className="mb-2 text-sm text-destructive">No customer has that mobile number.</p>}

      {list.rows.length === 0 ? (
        <EmptyState title="No activity matches">Try a wider date range or fewer filters.</EmptyState>
      ) : (
        <ol className="divide-y overflow-hidden rounded-xl border bg-card">
          {list.rows.map((r) => (
            <li key={r.id} className="px-4 py-3">
              <div className="flex flex-wrap items-baseline justify-between gap-x-3">
                <p className="text-sm font-medium">
                  {describeAction(r.action)}
                  {r.currentStatus && (
                    <span className="ml-2">
                      <MessageStatus status={r.currentStatus} />
                    </span>
                  )}
                </p>
                <p className="text-xs text-muted-foreground">
                  {r.actorName ?? "System"} · {formatDateTime(r.createdAt)}
                </p>
              </div>
              <p className="text-xs text-muted-foreground">
                {r.entity} #{r.entityId}
                {r.customerId && (
                  <>
                    {" · "}
                    <Link href={`/customers/${r.customerId}`} className="underline">
                      {customerLabel(r.customerName)}
                    </Link>
                  </>
                )}
              </p>
              <Changes before={r.before} after={r.after} />
            </li>
          ))}
        </ol>
      )}
      <Pagination page={list.page} pageSize={list.pageSize} total={list.total} href={(p) => withParams("/activity", params, { page: p })} />
    </div>
  );
}
