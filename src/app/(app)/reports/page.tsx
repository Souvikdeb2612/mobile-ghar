import Link from "next/link";
import { EmptyState, PageHeader, Pagination } from "@/components/page";
import { ProfitAmount, ReportTable, Unavailable } from "@/components/report-table";
import { buttonVariants } from "@/components/ui/button";
import { Input, Label, NativeSelect } from "@/components/ui/input";
import { formatDateTime, formatPlainDate } from "@/lib/dates";
import { formatPaise } from "@/lib/money";
import { getDb } from "@/server/db";
import { reportBrands, reportFilter, salesReport, supplierReport, type ReportFilter } from "@/server/services/reports";
import { requirePermission } from "@/server/session";

export const metadata = { title: "Business reports" };

const number = (label: string) => ({ label, number: true as const });
const pieces = new Intl.NumberFormat("en-IN", { maximumFractionDigits: 3 });
const linkStyle = "font-semibold text-primary underline-offset-4 hover:underline";

function reportUrl(f: ReportFilter, changes: Partial<ReportFilter>, hash: string) {
  const params = new URLSearchParams();
  for (const [key, value] of Object.entries({ ...f, ...changes })) {
    if (value === null || value === "" || (key.endsWith("Page") && value === 1)) continue;
    params.set(key, String(value));
  }
  return "/reports?" + params.toString() + "#" + hash;
}

export default async function ReportsPage({ searchParams }: PageProps<"/reports">) {
  await requirePermission("viewReports");
  const filter = reportFilter(await searchParams);
  const db = getDb();
  const brandList = await reportBrands(db);
  const validDates = filter.from <= filter.to;
  const [sales, supplier] = validDates
    ? await Promise.all([salesReport(db, filter), supplierReport(db, filter, brandList)])
    : [null, null];
  const financeLabel = sales?.financeGroups.find((row) => row.lenderId === filter.lender)?.lender;

  return (
    <div className="space-y-8">
      <PageHeader title="Business reports" back={{ href: "/", label: "Dashboard" }}
        description="Sales, finance and supplier purchases for the selected dates."
        actions={<Link href="/imports/tally" className={buttonVariants({ variant: "outline" })}>Tally sync status</Link>} />

      <form action="/reports" className="panel grid items-end gap-3 p-4 sm:grid-cols-2 xl:grid-cols-[1fr_1fr_1.3fr_2fr_auto]">
        <div className="space-y-1.5"><Label htmlFor="report-from">From</Label><Input type="date" id="report-from" name="from" defaultValue={filter.from} /></div>
        <div className="space-y-1.5"><Label htmlFor="report-to">To</Label><Input type="date" id="report-to" name="to" defaultValue={filter.to} /></div>
        <div className="space-y-1.5">
          <Label htmlFor="report-brand">Brand</Label>
          <NativeSelect id="report-brand" name="brand" defaultValue={filter.brand ?? ""}>
            <option value="">All brands</option>
            <option value="unknown">Unassigned</option>
            {brandList.map((brand) => <option key={brand.id} value={brand.id}>{brand.name}</option>)}
          </NativeSelect>
        </div>
        <div className="space-y-1.5"><Label htmlFor="report-q">Search transactions</Label>
          <Input id="report-q" name="q" type="search" maxLength={100} defaultValue={filter.q} placeholder="Bill, name, mobile, IMEI or item" />
        </div>
        <div className="flex gap-2">
          <button type="submit" className={buttonVariants()}>Filter</button>
          <Link href="/reports" className={buttonVariants({ variant: "ghost" })}>Clear</Link>
        </div>
      </form>

      {sales && supplier ? <>
        <nav aria-label="Report sections" className="view-tabs">
          <a className="view-tab" href="#sales">Sales data</a>
          <a className="view-tab" href="#finance">Finance</a>
          <a className="view-tab" href="#purchases">Purchases</a>
        </nav>

        <section id="sales" aria-labelledby="sales-heading" className="scroll-mt-20 space-y-4">
          <div>
            <h2 id="sales-heading" className="text-xl font-semibold tracking-tight">Sales data</h2>
            <p className="text-sm text-muted-foreground">Pieces count recorded phones. Purchase cost comes from the supplier purchase in Tally with the same IMEI, including GST. Profit / loss counts only those phones.</p>
          </div>
          <ReportTable caption="Sales by brand" columns={["Brand", number("Pieces sold"), number("Recorded sales"), number("Purchase cost incl. GST"), number("Profit / loss")]}>
            {sales.groups.map((group) => <tr key={group.brandId ?? "unknown"}>
              <td><Link className={linkStyle} href={reportUrl(filter, { brand: group.brandId ?? "unknown", salesPage: 1, financePage: 1, purchasePage: 1 }, "sales-transactions")}>
                {group.brand ?? "Unassigned"}
              </Link></td>
              <td data-number>{pieces.format(group.pieces)}</td><td data-number>{formatPaise(group.valuePaise)}</td>
              <td data-number>{group.costedPieces ? <>{formatPaise(group.costPaise)}
                <span className="block text-xs text-muted-foreground">{pieces.format(group.costedPieces)} of {pieces.format(group.pieces)} pieces</span></> : <Unavailable />}</td>
              <td data-number>{group.costedPieces ? <ProfitAmount paise={group.profitPaise} /> : <Unavailable />}</td>
            </tr>)}
            {sales.groups.length === 0 && <tr><td colSpan={5} className="text-muted-foreground">No sales match these filters.</td></tr>}
          </ReportTable>

          <div id="sales-transactions" className="scroll-mt-20">
            <h3 className="mb-2 font-semibold">Sales transactions</h3>
            <ReportTable caption="Sales transactions" columns={["Date", "Invoice", "Customer", "Item", "IMEI", number("Recorded line amount"), number("Purchase cost incl. GST"), number("Profit / loss")]}>
              {sales.sales.map((sale) => <tr key={sale.id}>
                <td className="whitespace-nowrap">{formatPlainDate(sale.date)}</td>
                <td><Link className={linkStyle} href={"/reports/sales/" + sale.id}>{sale.billNo}</Link></td>
                <td><Link href={"/customers/" + sale.customerId} className={linkStyle}>{sale.customer}</Link>
                  <span className="block whitespace-nowrap text-xs text-muted-foreground">{sale.mobile}</span></td>
                <td>{[sale.brand, sale.model, sale.variant].filter(Boolean).join(" · ") || <Unavailable />}</td>
                <td className="whitespace-nowrap font-mono text-xs">{sale.imei1 || <Unavailable />}</td>
                <td data-number>{formatPaise(sale.amountPaise)}</td>
                <td data-number>{sale.costPaise === null ? <Unavailable /> : formatPaise(sale.costPaise)}</td>
                <td data-number>{sale.costPaise === null ? <Unavailable /> : <ProfitAmount paise={sale.amountPaise - sale.costPaise} />}</td>
              </tr>)}
              {sales.sales.length === 0 && <tr><td colSpan={8} className="text-muted-foreground">No customer sales in this view.</td></tr>}
            </ReportTable>
            <Pagination {...sales.salesWindow} href={(page) => reportUrl(filter, { salesPage: page }, "sales-transactions")} />
          </div>
        </section>

        <section id="finance" aria-labelledby="finance-heading" className="scroll-mt-20 space-y-4">
          <div>
            <h2 id="finance-heading" className="text-xl font-semibold tracking-tight">Finance</h2>
            <p className="text-sm text-muted-foreground">Down payments come from saved EMI plans. Lender contributions need a confirmed Tally ledger mapping.</p>
          </div>
          <ReportTable caption="Finance by provider" columns={["Provider", number("Sale items"), number("Down payments recorded"), number("Recorded down payments"), number("Lender contribution")]}>
            {sales.financeGroups.map((group) => <tr key={group.lenderId ?? "unknown"}>
              <td>{group.lenderId ? <Link className={linkStyle} href={reportUrl(filter, { lender: group.lenderId, financePage: 1 }, "finance-transactions")}>
                {group.lender}
              </Link> : "Unassigned"}</td>
              <td data-number>{pieces.format(group.sales)}</td><td data-number>{pieces.format(group.downPayments)}</td>
              <td data-number>{group.downPayments ? formatPaise(group.amountPaise) : <Unavailable />}</td><td data-number><Unavailable /></td>
            </tr>)}
            {sales.financeGroups.length === 0 && <tr><td colSpan={5} className="text-muted-foreground">No finance sales match these filters.</td></tr>}
          </ReportTable>
          <div id="finance-transactions" className="scroll-mt-20">
            <div className="mb-2 flex flex-wrap items-center gap-3">
              <h3 className="font-semibold">{financeLabel ? financeLabel + " transactions" : "Finance transactions"}</h3>
              {filter.lender && <Link href={reportUrl(filter, { lender: null, financePage: 1 }, "finance-transactions")} className={linkStyle}>All providers</Link>}
            </div>
            <ReportTable caption="Finance transactions" columns={["Date", "Invoice", "Customer", "Provider", number("Sale amount"), number("Down payment")]}>
              {sales.finance.map((sale) => <tr key={sale.id}>
                <td className="whitespace-nowrap">{formatPlainDate(sale.date)}</td>
                <td><Link className={linkStyle} href={"/reports/sales/" + sale.id}>{sale.billNo}</Link></td>
                <td><Link className={linkStyle} href={"/customers/" + sale.customerId}>{sale.customer}</Link></td>
                <td>{sale.lender ?? <Unavailable />}</td><td data-number>{formatPaise(sale.amountPaise)}</td>
                <td data-number>{sale.downPaymentPaise === null ? <Unavailable /> :
                  <Link href={"/emis/" + sale.planId} className={linkStyle}>{formatPaise(sale.downPaymentPaise)}</Link>}</td>
              </tr>)}
              {sales.finance.length === 0 && <tr><td colSpan={6} className="text-muted-foreground">No finance transactions in this view.</td></tr>}
            </ReportTable>
            <Pagination {...sales.financeWindow} href={(page) => reportUrl(filter, { financePage: page }, "finance-transactions")} />
          </div>
        </section>

        <section id="purchases" aria-labelledby="purchases-heading" className="scroll-mt-20 space-y-4">
          <div>
            <h2 id="purchases-heading" className="text-xl font-semibold tracking-tight">Purchases</h2>
            <p className="text-sm text-muted-foreground">Supplier stock purchases from Tally. Brand totals use recorded item values.</p>
          </div>
          <ReportTable caption="Supplier purchases by brand" columns={["Brand", number("Quantity purchased"), number("Recorded item value")]}>
            {supplier.groups.map((group) => <tr key={group.brandId ?? "unknown"}>
              <td><Link className={linkStyle} href={reportUrl(filter, { brand: group.brandId ?? "unknown", salesPage: 1, financePage: 1, purchasePage: 1 }, "purchase-vouchers")}>
                {group.brand}
              </Link></td><td data-number>{pieces.format(group.quantity)}</td><td data-number>{formatPaise(group.amountPaise)}</td>
            </tr>)}
            {supplier.groups.length === 0 && <tr><td colSpan={3} className="text-muted-foreground">
              {supplier.sources.some((source) => source.lastPurchase) ? "No saved purchases match these filters." : "Waiting for the first supplier-purchase sync."}
            </td></tr>}
          </ReportTable>

          <div id="purchase-vouchers" className="scroll-mt-20">
            <h3 className="mb-2 font-semibold">Supplier vouchers</h3>
            <ReportTable caption="Supplier purchase vouchers" columns={["Date", "Tally voucher", "Supplier", "Supplier reference", number("Quantity"), number("Invoice total"), "Status"]}>
              {supplier.vouchers.map((v) => <tr key={v.id}>
                <td className="whitespace-nowrap">{formatPlainDate(v.voucherDate)}</td>
                <td><Link className={linkStyle} href={"/reports/purchases/" + v.id}>{v.voucherNo || "Open voucher"}</Link></td>
                <td>{v.supplier || <Unavailable />}</td><td>{v.supplierReference ?? <Unavailable />}</td>
                <td data-number>{v.quantity === null ? <Unavailable /> : pieces.format(v.quantity)}</td>
                <td data-number>{v.invoicePaise === null ? <Unavailable /> : formatPaise(v.invoicePaise)}</td>
                <td className="whitespace-nowrap">{v.status === "saved" ? "Synced" : v.status === "cancelled" ? "Cancelled" : "Needs review"}</td>
              </tr>)}
              {supplier.vouchers.length === 0 && <tr><td colSpan={7} className="text-muted-foreground">No supplier vouchers in this view.</td></tr>}
            </ReportTable>
            <Pagination {...supplier.window} href={(page) => reportUrl(filter, { purchasePage: page }, "purchase-vouchers")} />
          </div>
          {supplier.sources.length > 0 && <ul className="space-y-1 text-xs text-muted-foreground">
            {supplier.sources.map((source) => <li key={source.company}>
              <strong>{source.company}</strong> · From {formatPlainDate(source.start)} ·
              {source.lastPurchase ? " Purchase sync " + formatDateTime(source.lastPurchase) : " Purchase sync pending"}
            </li>)}
          </ul>}
        </section>
      </> : <EmptyState title="Check the date range">The end date needs to be on or after the start date.</EmptyState>}
    </div>
  );
}
