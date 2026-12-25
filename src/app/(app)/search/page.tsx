import { ChevronRight } from "lucide-react";
import Link from "next/link";
import { redirect } from "next/navigation";
import { PersonAvatar } from "@/components/brand";
import { EmptyState, PageHeader } from "@/components/page";
import { SearchBox } from "@/components/search-box";
import { buttonVariants } from "@/components/ui/button";
import { customerLabel } from "@/lib/customer-name";
import { formatMobile } from "@/lib/phone";
import { describeSearch } from "@/lib/search-query";
import { getDb } from "@/server/db";
import { search } from "@/server/services/search";
import { requirePermission } from "@/server/session";

export const metadata = { title: "Search" };

export default async function SearchPage({ searchParams }: PageProps<"/search">) {
  await requirePermission("view");
  const sp = await searchParams;
  const q = typeof sp.q === "string" ? sp.q : "";
  const { query, results } = q ? await search(getDb(), q) : { query: { kind: "empty" as const }, results: [] };

  // An exact match on a mobile number or IMEI goes straight to the customer.
  const unique = new Set(results.map((r) => r.customerId));
  if ((query.kind === "mobile" || query.kind === "imei") && unique.size === 1 && results[0]) {
    redirect(`/customers/${results[0].customerId}${results[0].purchaseId ? `#purchase-${results[0].purchaseId}` : ""}`);
  }

  return (
    <div className="mx-auto max-w-3xl space-y-4">
      <PageHeader title="Customer search" description="Look up a mobile number, IMEI, bill, voucher card or name." />
      <SearchBox key={q} size="large" defaultValue={q} autoFocus={!q} />
      {query.kind !== "empty" && (
        <p role="status" className="text-sm text-muted-foreground">
          {results.length === 50 ? "First 50 matches" : `${results.length} ${results.length === 1 ? "match" : "matches"}`} · Searched by {describeSearch(query)}
        </p>
      )}
      {query.kind !== "empty" && results.length === 0 && (
        <EmptyState
          title="No customer found"
          action={
            query.kind === "mobile" ? (
              <Link className={buttonVariants()} href={`/customers/new?mobile=${encodeURIComponent(query.mobile)}`}>
                Add {formatMobile(query.mobile)} as a new customer
              </Link>
            ) : (
              <Link className={buttonVariants({ variant: "outline" })} href="/customers/new">
                Add a new customer
              </Link>
            )
          }
        >
          {query.kind === "name" ? "Try fewer letters, or search by mobile number." : "Check the number and try again. Archived customers don't appear in search."}
        </EmptyState>
      )}
      {results.length > 0 && (
        <ul className="panel divide-y overflow-hidden">
          {results.map((r, i) => (
            <li key={`${r.customerId}-${r.purchaseId ?? i}`}>
              <Link
                href={`/customers/${r.customerId}${r.purchaseId ? `#purchase-${r.purchaseId}` : ""}`}
                className="flex items-center gap-3 px-4 py-3.5 transition-colors hover:bg-muted/65 focus-visible:outline-offset-[-3px]"
              >
                <PersonAvatar name={r.name} />
                <div className="min-w-0 flex-1">
                  <p className="truncate font-semibold">{customerLabel(r.name)}</p>
                  <p className="text-sm text-muted-foreground">{formatMobile(r.mobile)}</p>
                  <p className="mt-0.5 text-xs text-muted-foreground [overflow-wrap:anywhere]">{r.matchedOn}</p>
                </div>
                <ChevronRight className="size-4 shrink-0 text-muted-foreground" aria-hidden />
              </Link>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
