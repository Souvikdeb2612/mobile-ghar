import { stockVisible, stockTabs } from "@/lib/stock-category";
import { stockValue } from "@/lib/stock-value";
import Link from "next/link";
import { PageHeader } from "@/components/page";
import { Input, NativeSelect } from "@/components/ui/input";
import { Button } from "@/components/ui/button";
import { formatDateTime, todayIST } from "@/lib/dates";
import { brandMatcher, findBrandInText } from "@/lib/list-match";
import { formatPaise } from "@/lib/money";
import { getDb, getPool } from "@/server/db";
import { reportBrands } from "@/server/services/reports";
import { requirePermission } from "@/server/session";
import type { StockItem } from "@/server/tally/stock";

export const metadata = { title: "Stock ledger" };
type Source = {
  id: number;
  company: string;
  issue: string | null;
  checked: Date | null;
  last: Date | null;
  day: string | null;
  synced: Date | null;
  items: StockItem[] | null;
};
const issues: Record<string, string> = {
  company:
    "Company could not be verified. Open only the paired company in TallyPrime.",
  names: "Check for missing or duplicate stock item names in Tally.",
  units:
    "Tally returned an unreadable quantity or value. Check the stock units.",
  empty:
    "Tally returned no closing balances. Check Stock Summary and export permissions.",
  upload: "The stock upload failed. Check the billing PC connector status.",
  export: "The stock export failed. Check TallyPrime on the billing PC.",
};
type Line = StockItem & { company: string; brand: string };
const fmt = new Intl.NumberFormat("en-IN", { maximumFractionDigits: 4 });
function quantity(items: StockItem[]) {
  const units = new Map<string, number>();
  for (const i of items) {
    const unit = /^(pcs?|pieces?|nos?|units?|numbers?|ea|each)\.?$/i.test(
      i.unit.trim(),
    )
      ? "pcs"
      : i.unit.trim() || "units";
    units.set(unit, (units.get(unit) ?? 0) + i.qty);
  }
  return (
    Array.from(units, ([unit, n]) => fmt.format(n) + " " + unit).join(" · ") ||
    "0 pcs"
  );
}
function amount(items: StockItem[]) {
  const { paise, missing } = stockValue(items);
  if (paise === null) return "Unvalued";
  return formatPaise(paise) + (missing ? " *" : "");
}
export default async function Stock({
  searchParams,
}: {
  searchParams: Promise<{ source?: string; q?: string; category?: string }>;
}) {
  await requirePermission("viewReports");
  const { source, q = "", category } = await searchParams;
  const tab = category === "parts" || category === "negative" || category === "all" || category === "accessories" || category === "other" ? category : "phones";
  const [{ rows }, brands] = await Promise.all([
    getPool().query<Source>(
      `SELECT s.id,s.company,s.last_sync_at AS last,h.checked_at AS checked,h.issue,b.as_of::text AS day,b.synced_at AS synced,b.items FROM tally_sources s LEFT JOIN tally_stock b ON b.source_id=s.id LEFT JOIN tally_stock_health h ON h.source_id=s.id WHERE s.token_hash IS NOT NULL ORDER BY s.company`,
    ),
    reportBrands(getDb()),
  ]);
  const selected = rows.filter((s) => !source || String(s.id) === source);
  const matcher = brandMatcher(brands);
  const names = new Map(brands.map((b) => [b.id, b.name]));
  const results: Line[] = selected
    .flatMap((s) =>
      (s.items ?? []).map((i) => {
        const id =
          findBrandInText(i.name, matcher) ?? findBrandInText(i.group, matcher);
        return {
          ...i,
          company: s.company,
          brand:
            id === null
              ? "Group · " + (i.group || "Unassigned")
              : names.get(id)!,
        };
      }),
    )
    .filter((i) =>
      [i.brand, i.group, i.name, i.company].some((t) =>
        t.toLowerCase().includes(q.trim().toLowerCase()),
      ),
    );
  const items = results.filter(i => stockVisible(i, tab));
  const groups = new Map<string, Line[]>();
  for (const i of items) {
    const list = groups.get(i.brand) ?? [];
    list.push(i);
    groups.set(i.brand, list);
  }
  const missing = items.filter(i => i.value === null);
  const ready = selected.some((s) => s.synced);
  return (
    <>
      <PageHeader
        title="Stock ledger"
        description="Closing stock from Tally · Select a brand to see its items."
        actions={
          <Link className="font-semibold text-primary" href="/imports/tally">
            Tally sync
          </Link>
        }
      />
      <Link className="panel block p-4 mb-4 text-primary font-semibold" href="/stock/devices">Branch inventory · IMEI history and transfers →</Link>
      <nav aria-label="Stock category" className="mb-4 flex flex-wrap gap-2">
        {Object.entries(stockTabs).map(([key, label]) => (
          <Link key={key} href={{pathname:"/stock",query:{source,q,category:key}}}
            aria-current={key === tab ? "page" : undefined}
            className={"rounded-lg border px-3 py-2 text-sm font-semibold " + (key === tab ? "bg-primary text-primary-foreground" : "bg-background")}>
            {label}
          </Link>
        ))}
      </nav>
      <form className="mb-4 flex flex-wrap items-center gap-2">
        <input type="hidden" name="category" value={tab} />
        <NativeSelect
          name="source"
          aria-label="Tally company"
          defaultValue={source ?? ""}
          className="max-w-full"
        >
          <option value="">All companies</option>
          {rows.map((r) => (
            <option key={r.id} value={r.id}>
              {r.company}
            </option>
          ))}
        </NativeSelect>
        <Input
          name="q"
          aria-label="Search stock"
          className="min-w-40 flex-1"
          placeholder="Brand, group or model"
          defaultValue={q}
        />
        <Button>Search</Button>
        <Link className="text-sm text-primary" href="/stock">
          Reset
        </Link>
      </form>
      <div className="mb-5 space-y-1 text-sm text-muted-foreground">
        {selected.map((s) => (
          <p key={s.id}>
            {s.company} ·{" "}
            {s.synced
              ? "Last sync " + formatDateTime(s.synced)
              : "Waiting for Tally"}{" "}
            {s.synced && s.day !== todayIST() && " · Previous day’s stock"}
            {s.last &&
              !s.synced &&
              " · Billing PC last connected " + formatDateTime(s.last)}
            {s.issue && s.checked && (!s.synced || s.checked > s.synced) && (
              <span className="block text-destructive">
                {formatDateTime(s.checked)} · {issues[s.issue]}
              </span>
            )}
          </p>
        ))}
      </div>
      {!ready ? (
        <div className="panel p-6">
          <h2 className="font-semibold">Waiting for closing stock</h2>
          <p className="mt-2 text-sm text-muted-foreground">
            {rows.length
              ? "On the Windows billing PC, open TallyPrime and run MobileGharStock.exe under the usual billing login. Stock sync starts automatically for paired companies. Refresh this page when it finishes."
              : "Connect your billing PC under Tally sync."}
          </p>
          {rows.length>0 && <a className="mt-4 inline-block rounded-lg bg-primary px-4 py-3 text-sm font-semibold text-primary-foreground" download href="/imports/tally/download?stock=1">Download MobileGharStock.exe for Windows</a>}
        </div>
      ) : (
        <>
          {selected.some((s) => !s.synced) && (
            <p className="mb-3 text-sm">
              Totals include synced companies only.
            </p>
          )}
          <div className="mb-5 grid gap-3 sm:grid-cols-2">
            {[
              [stockTabs[tab] + " · Quantity", quantity(items)],
              [missing.length ? "Stock value (partial)" : "Total stock value", amount(items)],
            ].map(([label, n]) => (
              <div className="panel p-4" key={label}>
                <div className="text-sm text-muted-foreground">{label}</div>
                <div className="mt-1 text-2xl font-semibold tabular-nums">
                  {n}
                </div>
              </div>
            ))}
          </div>
          {missing.length > 0 && (
            <details className="panel mb-4 p-4 text-sm">
              <summary className="cursor-pointer font-semibold">
                * {missing.length} items without a Tally value ({quantity(missing)}) · View items
              </summary>
              <p className="my-2 text-muted-foreground">
                Quantities include these balances. Starred values exclude them.
                Check the stock entries in TallyPrime and sync again.
              </p>
              {missing.map(i => (
                <div className="flex justify-between gap-3 border-t py-2" key={JSON.stringify([i.company,i.name])}>
                  <span>{i.brand} · {i.name} · {i.company}</span>
                  <span className="shrink-0">{quantity([i])}</span>
                </div>
              ))}
            </details>
          )}
          <div className="panel divide-y">
            <div className="grid grid-cols-[1fr_25%_33%] gap-1 p-3 text-xs font-medium text-muted-foreground">
              <span>Brand / group</span>
              <span className="text-right">Quantity</span>
              <span className="text-right">Stock value</span>
            </div>
            {[...groups]
              .sort(([a], [b]) => a.localeCompare(b))
              .map(([brand, list]) => (
                <details key={brand}>
                  <summary className="grid cursor-pointer grid-cols-[1fr_25%_33%] gap-1 p-3 text-sm font-semibold tabular-nums hover:bg-accent [overflow-wrap:anywhere]">
                    <span>› {brand}</span>
                    <span className="text-right">{quantity(list)}</span>
                    <span className="text-right">{amount(list)}</span>
                  </summary>
                  {list
                    .sort((a, b) => a.name.localeCompare(b.name))
                    .map((i) => (
                      <div
                        className="border-t bg-muted/30 px-4 py-3 text-sm"
                        key={JSON.stringify([i.company, i.name])}
                      >
                        <div className="font-medium">{i.name}</div>
                        <div className="text-xs text-muted-foreground">
                          {i.company} · {i.group}
                        </div>
                        <div className="mt-1 flex justify-between tabular-nums">
                          <span>{quantity([i])}</span>
                          <span>
                            {i.value === null
                              ? "Value unavailable"
                              : amount([i])}
                          </span>
                        </div>
                      </div>
                    ))}
                </details>
              ))}
            {!items.length && (
              <p className="p-5 text-sm">No matching stock items.</p>
            )}
          </div>
          <p className="mt-3 text-xs text-muted-foreground">
            Only positive Tally balances count as available. Check negative entries against bills in Tally. Unmatched brands appear under their
            Tally group.
          </p>
        </>
      )}
    </>
  );
}
