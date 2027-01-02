import {LedgerSummary} from "./ledger/summary";
import {StoreSummary} from "../store-summary";
import {MonthCheck} from "./month-check";
import { DoCounts } from "./do-counts";
import Link from "next/link";
import { EmptyState, LinkTabs, PageHeader, Pagination } from "@/components/page";
import { ProfitAmount, ReportTable, Unavailable } from "@/components/report-table";
import { buttonVariants } from "@/components/ui/button";
import { Input, Label, NativeSelect } from "@/components/ui/input";
import { customerLabel } from "@/lib/customer-name";
import { formatDateTime, formatPlainDate } from "@/lib/dates";
import { formatPaise } from "@/lib/money";
import { paymentNotes, paymentTypeLabel } from "@/lib/sale-payment";
import { getDb } from "@/server/db";
import { journalFinanceReport, type FinancePayments } from "@/server/services/finance-report";
import { paymentReport, type PaymentMethod } from "@/server/services/payment-report";
import { reportBrands, reportFilter, salesReport, supplierReport, type ReportFilter } from "@/server/services/reports";
import { salePayments, type SaleRowPayment } from "@/server/services/sale-payments";
import { requirePermission } from "@/server/session";

export const metadata = { title: "Business reports" };

const number = (label: string) => ({ label, number: true as const });
const pieces = new Intl.NumberFormat("en-IN", { maximumFractionDigits: 3 });
const linkStyle = "font-semibold text-primary underline-offset-4 hover:underline";

const paymentColumns = [
  { label: "Cash", key: "cashPaise" },
  { label: "UPI", key: "upiPaise" },
  { label: "Pine Labs", key: "pineLabsPaise" },
  { label: "Paid by customer", key: "paidPaise" },
] as const;
const providerColumns = ["Provider", number("Linked settlements"), number("Lender contribution"), ...paymentColumns.map(({ label }) => number(label))];
const settlementColumns = ["Date", "Journal", "Customer", "Bill", "Provider", number("Lender contribution"), ...paymentColumns.map(({ label }) => number(label))];

function FinancePaymentCells({ payments }: { payments: FinancePayments }) {
  return paymentColumns.map(({ key }) => <td key={key} data-number className="whitespace-nowrap">{formatPaise(payments[key])}</td>);
}

const salePaymentColumns = [
  { label: "Finance", key: "financePaise" },
  { label: "Cash", key: "cashPaise" },
  { label: "UPI", key: "upiPaise" },
  { label: "Pine Labs", key: "pineLabsPaise" },
] as const;
const saleColumns = ["Date", "Invoice", "Customer", "Item", "IMEI", number("Recorded line amount"), "Payment type",
  ...salePaymentColumns.map(({ label }) => number(label)), number("Purchase cost incl. GST"), number("Profit / loss")];

function SalePaymentCells({ sale, payment }: { sale: { payment: "cash" | "finance"; lender: string | null }; payment: SaleRowPayment | undefined }) {
  const split = payment?.status === "split" ? payment : null;
  return <>
    <td className="min-w-36">{paymentTypeLabel(sale, payment ?? { status: "recorded" })}
      {payment && paymentNotes(payment).map((note) => <span key={note.label} className="block text-xs text-muted-foreground">
        {note.label} <span className="whitespace-nowrap">{formatPaise(note.amountPaise)}</span></span>)}
      {split && split.billItems > 1 && <span className="block text-xs text-muted-foreground">Whole bill, {split.billItems} items</span>}</td>
    {salePaymentColumns.map(({ key }) => <td key={key} data-number className="whitespace-nowrap">{split ? formatPaise(split[key]) : <Unavailable />}</td>)}
  </>;
}

const views = [
  { key: "sales", label: "Sales data" },
  { key: "finance", label: "Finance" },
  { key: "cash", label: "Cash" },
  { key: "upi", label: "UPI" },
  { key: "pine-labs", label: "Pine Labs" },
  { key: "purchases", label: "Purchases" },
] as const;
const methodLabels: Record<PaymentMethod, string> = { cash: "Cash", upi: "UPI", "pine-labs": "Pine Labs" };
const isMethod = (view: string): view is PaymentMethod => view in methodLabels;
type ReportView = (typeof views)[number]["key"];

function reportView(value: string | string[] | undefined): ReportView {
  return views.find((v) => v.key === value)?.key ?? "sales";
}

function reportUrl(f: ReportFilter, view: ReportView, changes: Partial<ReportFilter> = {}, hash?: string) {
  const params = new URLSearchParams();
  if (view !== "sales") params.set("view", view);
  for (const [key, value] of Object.entries({ ...f, ...changes })) {
    if (value === null || value === "" || (key.endsWith("Page") && value === 1)) continue;
    params.set(key, String(value));
  }
  const query = params.toString();
  return "/reports" + (query ? "?" + query : "") + (hash ? "#" + hash : "");
}

export default async function ReportsPage({ searchParams }: PageProps<"/reports">) {
  await requirePermission("viewReports");
  const params = await searchParams;
  const filter = reportFilter(params);
  const view = reportView(params.view);
  const db = getDb();
  const brandList = await reportBrands(db);
  const validDates = filter.from <= filter.to;
  const [sales, supplier, journals, methodReport] = validDates
    ? await Promise.all([
        view === "sales" || view === "finance" ? salesReport(db, filter) : null,
        view === "purchases" ? supplierReport(db, filter, brandList) : null,
        view === "sales" || view === "finance" ? journalFinanceReport(db, filter) : null,
        isMethod(view) ? paymentReport(db, filter, view) : null,
      ])
    : [null, null, null, null];
  const payments = view === "sales" && sales ? await salePayments(db, sales.sales.map((sale) => sale.id)) : null;
  const financeLabel = journals?.lenderName ?? sales?.financeGroups.find((row) => row.lenderId === filter.lender)?.lender;

  return (
    <div className="space-y-8">
      <PageHeader title="Business reports" back={{ href: "/", label: "Dashboard" }}
        description="Sales, finance, payments and supplier purchases for the selected dates."
        actions={<Link href="/imports/tally" className={buttonVariants({ variant: "outline" })}>Tally sync status</Link>} />

      <form action="/reports" className="panel grid items-end gap-3 p-4 sm:grid-cols-2 xl:grid-cols-[1fr_1fr_1.3fr_2fr_auto]">
        {view !== "sales" && <input type="hidden" name="view" value={view} />}
        {view === "finance" && filter.lender != null && <input type="hidden" name="lender" value={filter.lender} />}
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
          <Link href={view === "sales" ? "/reports" : "/reports?view=" + view} className={buttonVariants({ variant: "ghost" })}>Clear</Link>
        </div>
      </form>

      {validDates ? <div>
        <Link href={"/reports/ledger?from="+filter.from+"&to="+filter.to} className={linkStyle}>Reconcile · Branch & payment filters · Export CSV · Sync Tally Now →</Link>
        <p>Ledger summary uses dates only. Detail filters below apply to the original reports.</p>
        <LedgerSummary from={filter.from} to={filter.to}/>
        <LinkTabs label="Report sections" current={view}
          tabs={views.map((v) => ({ key: v.key, label: v.label, href: reportUrl(filter, v.key, { salesPage: 1, financePage: 1, purchasePage: 1, journalPage: 1, paymentPage: 1 }) }))} />

        {journals && <div className="my-4 min-w-0 space-y-3 wrap-anywhere [&_input]:min-w-0 [&_input]:max-w-full">
          <StoreSummary from={filter.from} to={filter.to}/>
          <MonthCheck to={filter.to} notice={params.check}/>
          <section className="panel space-y-2 p-4">
            <h3 className="font-semibold">Tally journal check</h3>
            <p className="text-sm text-muted-foreground">All saved journals in this date range, before search and brand filters. Each provider counts once per journal. These are not loan approvals. Only linked settlements enter the finance totals.</p>
            {journals.audit.length === 0 && <p>No finance journals found for these dates. <Link className={linkStyle} href="/imports/tally">Check Tally sync status</Link></p>}
            {journals.audit.map(([name, row]) => (
              <details key={name} className="border-t py-2">
                <summary className="cursor-pointer text-sm">
                  <strong>{name}</strong> · {row.total} journals · {row.total - row.review.length} linked · {row.review.length} to review
                </summary>
                {row.review.length ? <ul className="mt-2 max-h-64 overflow-auto text-sm">
                  {row.review.map((item,i) => <li className="border-t py-2" key={i}>{formatPlainDate(item.date)} · Journal {item.voucher} · {item.reason}</li>)}
                </ul> : <p className="text-sm">All journals linked.</p>}
              </details>
            ))}
          </section>
        </div>}
        {view === "sales" && sales && <section id="sales" aria-labelledby="sales-heading" className="scroll-mt-20 space-y-4">
          <div>
            <h2 id="sales-heading" className="text-xl font-semibold tracking-tight">Sales data</h2>
            <p className="text-sm text-muted-foreground">Pieces count recorded phones. Purchase cost comes from the supplier purchase in Tally with the same IMEI, including GST. Profit / loss counts only those phones.</p>
          </div>
          <ReportTable caption="Sales by brand" columns={["Brand", number("Pieces sold"), number("Recorded sales"), number("Purchase cost incl. GST"), number("Profit / loss")]}>
            {sales.groups.map((group) => <tr key={group.brandId ?? "unknown"}>
              <td><Link className={linkStyle} href={reportUrl(filter, "sales", { brand: group.brandId ?? "unknown", salesPage: 1, financePage: 1, purchasePage: 1 }, "sales-transactions")}>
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
            <h3 className="font-semibold">Sales transactions</h3>
            <p className="mb-2 text-sm text-muted-foreground">Payment amounts come from Tally and are for the whole bill. A dash means Tally doesn&apos;t show the split for that bill.</p>
            <ReportTable caption="Sales transactions" columns={saleColumns}>
              {sales.sales.map((sale) => <tr key={sale.id}>
                <td className="whitespace-nowrap">{formatPlainDate(sale.date)}</td>
                <td><Link className={linkStyle} href={"/reports/sales/" + sale.id}>{sale.billNo}</Link></td>
                <td><Link href={"/customers/" + sale.customerId} className={linkStyle}>{customerLabel(sale.customer)}</Link>
                  <span className="block whitespace-nowrap text-xs text-muted-foreground">{sale.mobile}</span></td>
                <td className="min-w-32">{[sale.brand, sale.model, sale.variant].filter(Boolean).join(" · ") || <Unavailable />}</td>
                <td className="whitespace-nowrap font-mono text-xs">{sale.imei1 || <Unavailable />}</td>
                <td data-number>{formatPaise(sale.amountPaise)}</td>
                <SalePaymentCells sale={sale} payment={payments?.get(sale.id)} />
                <td data-number>{sale.costPaise === null ? <Unavailable /> : formatPaise(sale.costPaise)}</td>
                <td data-number>{sale.costPaise === null ? <Unavailable /> : <ProfitAmount paise={sale.amountPaise - sale.costPaise} />}</td>
              </tr>)}
              {sales.sales.length === 0 && <tr><td colSpan={saleColumns.length} className="text-muted-foreground">No customer sales in this view.</td></tr>}
            </ReportTable>
            <Pagination {...sales.salesWindow} href={(page) => reportUrl(filter, "sales", { salesPage: page }, "sales-transactions")} />
          </div>
        </section>}

        {view === "finance" && sales && journals && <section id="finance" aria-labelledby="finance-heading" className="scroll-mt-20 space-y-4">
          <div>
            <h2 id="finance-heading" className="text-xl font-semibold tracking-tight">Finance</h2>
            <p className="text-sm text-muted-foreground">From Tally settlement journals, by journal date. The customer total includes all payment methods.</p>
          </div>
          <details><summary className="cursor-pointer">Historical DO snapshots · includes revised orders</summary><DoCounts from={filter.from} to={filter.to} /></details>
          <ReportTable caption="Finance by provider" columns={providerColumns}>
            {journals.groups.map((group) => <tr key={group.lenderId ?? "unknown"}>
              <td>{group.lenderId ? <Link className={linkStyle} href={reportUrl(filter, "finance", { lender: group.lenderId, journalPage: 1 }, "finance-transactions")}>
                {group.lender}
              </Link> : <>{group.lender}
                <span className="block text-xs text-muted-foreground">{journals.unknownLedgers.join(", ")}. Add each as another name of its lender in Settings.</span></>}</td>
              <td data-number>{pieces.format(group.settlements)}</td>
              <td data-number>{formatPaise(group.lenderPaise)}</td>
              <FinancePaymentCells payments={group} />
            </tr>)}
            {journals.groups.length === 0 && <tr><td colSpan={providerColumns.length} className="text-muted-foreground">
              No finance settlements in Tally journals for these dates. Journals come through the Windows connector on the billing PC; check Tally sync status if you expected some.
            </td></tr>}
          </ReportTable>
          <div id="finance-transactions" className="scroll-mt-20">
            <div className="mb-2 flex flex-wrap items-center gap-3">
              <h3 className="font-semibold">{financeLabel ? financeLabel + " settlements" : "Finance settlements"}</h3>
              {filter.lender && <Link href={reportUrl(filter, "finance", { lender: null, journalPage: 1, financePage: 1 }, "finance-transactions")} className={linkStyle}>All providers</Link>}
            </div>
            <ReportTable caption="Finance settlements" columns={settlementColumns}>
              {journals.settlements.map((s) => <tr key={s.journalId}>
                <td className="whitespace-nowrap">{formatPlainDate(s.date)}</td>
                <td className="whitespace-nowrap">{s.voucherNo}</td>
                <td><Link className={linkStyle} href={"/customers/" + s.customerId}>{customerLabel(s.customer)}</Link>
                  <span className="block whitespace-nowrap text-xs text-muted-foreground">{s.mobile}</span></td>
                <td>{s.bill ? <Link className={linkStyle} href={"/reports/sales/" + s.bill.purchaseId}>{s.bill.billNo}</Link> : <Unavailable />}</td>
                <td>{s.lenders.map((l) => l.name).join(", ")}</td>
                <td data-number>{formatPaise(s.lenderPaise)}</td>
                <FinancePaymentCells payments={s} />
              </tr>)}
              {journals.settlements.length === 0 && <tr><td colSpan={settlementColumns.length} className="text-muted-foreground">No finance settlements in this view.</td></tr>}
            </ReportTable>
            <Pagination {...journals.window} href={(page) => reportUrl(filter, "finance", { journalPage: page }, "finance-transactions")} />
          </div>

          {sales.financeGroups.length > 0 && <div id="recorded-finance" className="scroll-mt-20 space-y-2">
            <h3 className="font-semibold">Sales recorded as finance</h3>
            <p className="text-sm text-muted-foreground">Sales whose bill names a lender, with down payments from saved EMI plans.</p>
            <ReportTable caption="Sales recorded as finance" columns={["Date", "Invoice", "Customer", "Provider", number("Sale amount"), number("Down payment")]}>
              {sales.finance.map((sale) => <tr key={sale.id}>
                <td className="whitespace-nowrap">{formatPlainDate(sale.date)}</td>
                <td><Link className={linkStyle} href={"/reports/sales/" + sale.id}>{sale.billNo}</Link></td>
                <td><Link className={linkStyle} href={"/customers/" + sale.customerId}>{customerLabel(sale.customer)}</Link></td>
                <td>{sale.lender ?? <Unavailable />}</td><td data-number>{formatPaise(sale.amountPaise)}</td>
                <td data-number>{sale.downPaymentPaise === null ? <Unavailable /> :
                  <Link href={"/emis/" + sale.planId} className={linkStyle}>{formatPaise(sale.downPaymentPaise)}</Link>}</td>
              </tr>)}
              {sales.finance.length === 0 && <tr><td colSpan={6} className="text-muted-foreground">No sales recorded as finance in this view.</td></tr>}
            </ReportTable>
            <Pagination {...sales.financeWindow} href={(page) => reportUrl(filter, "finance", { financePage: page }, "recorded-finance")} />
          </div>}
        </section>}

        {isMethod(view) && methodReport && <section id="payments" aria-labelledby="payments-heading" className="scroll-mt-20 space-y-4">
          <div>
            <h2 id="payments-heading" className="text-xl font-semibold tracking-tight">{methodLabels[view]}</h2>
            <p className="text-sm text-muted-foreground">Bills paid fully or partly by {view === "cash" ? "cash" : methodLabels[view]}, from Tally, by sale date.</p>
          </div>
          <dl className="panel grid gap-4 p-4 sm:grid-cols-3">
            <div><dt className="text-xs text-muted-foreground">Total {view === "cash" ? "cash" : methodLabels[view]}</dt>
              <dd className="text-2xl font-semibold tabular-nums">{formatPaise(methodReport.totalPaise)}</dd></div>
            <div><dt className="text-xs text-muted-foreground">Bills</dt>
              <dd className="text-2xl font-semibold tabular-nums">{pieces.format(methodReport.window.total)}</dd></div>
            <div><dt className="text-xs text-muted-foreground">Bills not counted</dt>
              <dd className="text-2xl font-semibold tabular-nums">{pieces.format(methodReport.unknownBills)}</dd>
              {methodReport.unknownBills > 0 && <dd className="text-xs text-muted-foreground">Tally doesn&apos;t show how they were paid. Sales data says why for each.</dd>}</div>
          </dl>
          <div id="payment-bills" className="scroll-mt-20">
            <ReportTable caption={methodLabels[view] + " payments"} columns={["Date", "Invoice", "Customer", "Item", "Payment type", number("Bill total"), number(methodLabels[view] + " amount")]}>
              {methodReport.bills.map((bill) => <tr key={bill.purchaseId}>
                <td className="whitespace-nowrap">{formatPlainDate(bill.date)}</td>
                <td><Link className={linkStyle} href={"/reports/sales/" + bill.purchaseId}>{bill.billNo}</Link></td>
                <td><Link className={linkStyle} href={"/customers/" + bill.customerId}>{customerLabel(bill.customer)}</Link>
                  <span className="block whitespace-nowrap text-xs text-muted-foreground">{bill.mobile}</span></td>
                <td className="min-w-32">{bill.items.length ? bill.items.map((item, i) => <span key={i} className="block">{item}</span>) : <Unavailable />}</td>
                <td className="min-w-32">{bill.paymentType}</td>
                <td data-number className="whitespace-nowrap">{formatPaise(bill.billPaise)}</td>
                <td data-number className="whitespace-nowrap font-semibold">{formatPaise(bill.amountPaise)}</td>
              </tr>)}
              {methodReport.bills.length === 0 && <tr><td colSpan={7} className="text-muted-foreground">
                No {view === "cash" ? "cash" : methodLabels[view]} payments for these dates and filters.
              </td></tr>}
            </ReportTable>
            <Pagination {...methodReport.window} href={(page) => reportUrl(filter, view, { paymentPage: page }, "payment-bills")} />
          </div>
        </section>}

        {view === "purchases" && supplier && <section id="purchases" aria-labelledby="purchases-heading" className="scroll-mt-20 space-y-4">
          <div>
            <h2 id="purchases-heading" className="text-xl font-semibold tracking-tight">Purchases</h2>
            <p className="text-sm text-muted-foreground">Supplier stock purchases from Tally. Brand totals use recorded item values.</p>
          </div>
          <ReportTable caption="Supplier purchases by brand" columns={["Brand", number("Quantity purchased"), number("Recorded item value")]}>
            {supplier.groups.map((group) => <tr key={group.brandId ?? "unknown"}>
              <td><Link className={linkStyle} href={reportUrl(filter, "purchases", { brand: group.brandId ?? "unknown", salesPage: 1, financePage: 1, purchasePage: 1 }, "purchase-vouchers")}>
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
            <Pagination {...supplier.window} href={(page) => reportUrl(filter, "purchases", { purchasePage: page }, "purchase-vouchers")} />
          </div>
          {supplier.sources.length > 0 && <ul className="space-y-1 text-xs text-muted-foreground">
            {supplier.sources.map((source) => <li key={source.company}>
              <strong>{source.company}</strong> · From {formatPlainDate(source.start)} ·
              {source.lastPurchase ? " Purchase sync " + formatDateTime(source.lastPurchase) : " Purchase sync pending"}
            </li>)}
          </ul>}
        </section>}
      </div> : <EmptyState title="Check the date range">The end date needs to be on or after the start date.</EmptyState>}
    </div>
  );
}
