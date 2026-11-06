import { ChevronRight } from "lucide-react";
import Link from "next/link";
import { redirect } from "next/navigation";
import { EmptyState } from "@/components/page";
import { SearchBox } from "@/components/search-box";
import { buttonVariants } from "@/components/ui/button";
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
    <div className="space-y-4">
      <h1 className="sr-only">Search</h1>
      <SearchBox size="large" defaultValue={q} autoFocus={!q} />
      {query.kind !== "empty" && (
        <p className="text-sm text-muted-foreground">
          Searched by {describeSearch(query)}: {results.length === 50 ? "first 50 matches" : `${results.length} ${results.length === 1 ? "match" : "matches"}`}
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
        <ul className="divide-y overflow-hidden rounded-xl border bg-card">
          {results.map((r, i) => (
            <li key={`${r.customerId}-${r.purchaseId ?? i}`}>
              <Link
                href={`/customers/${r.customerId}${r.purchaseId ? `#purchase-${r.purchaseId}` : ""}`}
                className="flex items-center justify-between gap-3 px-4 py-3 hover:bg-muted/50"
              >
                <div className="min-w-0">
                  <p className="truncate font-medium">{r.name}</p>
                  <p className="text-sm text-muted-foreground">{formatMobile(r.mobile)}</p>
                  <p className="truncate text-xs text-muted-foreground">{r.matchedOn}</p>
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
