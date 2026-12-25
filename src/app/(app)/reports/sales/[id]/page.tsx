import Link from "next/link";
import { notFound } from "next/navigation";
import { PageHeader } from "@/components/page";
import { ProfitAmount, ReportTable, Unavailable } from "@/components/report-table";
import { buttonVariants } from "@/components/ui/button";
import { customerLabel } from "@/lib/customer-name";
import { formatPlainDate } from "@/lib/dates";
import { formatPaise } from "@/lib/money";
import { formatMobile } from "@/lib/phone";
import { paymentAmounts, paymentTypeLabel } from "@/lib/sale-payment";
import { getDb } from "@/server/db";
import { reportSale } from "@/server/services/reports";
import { salePayments } from "@/server/services/sale-payments";
import { requirePermission } from "@/server/session";

export default async function ReportSalePage({ params }: PageProps<"/reports/sales/[id]">) {
  await requirePermission("viewReports");
  const id = Number((await params).id);
  if (!Number.isInteger(id) || id < 1 || id > 2147483647) notFound();
  const db = getDb();
  const result = await reportSale(db, id);
  if (!result) notFound();
  const { sale, lines } = result;
  const payment = (await salePayments(db, [sale.id])).get(sale.id) ?? { status: "recorded" as const };

  return (
    <div className="space-y-5">
      <PageHeader title={"Sale " + sale.billNo} back={{ href: "/reports", label: "Business reports" }}
        description={formatPlainDate(sale.date)}
        actions={<Link href={"/customers/" + sale.customerId} className={buttonVariants({ variant: "outline" })}>Customer record</Link>} />
      <dl className="panel grid gap-4 p-4 sm:grid-cols-3">
        <div><dt className="text-xs text-muted-foreground">Customer</dt><dd>{customerLabel(sale.customer)} · {formatMobile(sale.mobile)}</dd></div>
        <div><dt className="text-xs text-muted-foreground">Payment</dt><dd>{paymentTypeLabel(sale, payment)}
          {paymentAmounts(payment).map((row) => <span key={row.label} className="block text-sm text-muted-foreground">
            {row.label} <span className="whitespace-nowrap tabular-nums">{formatPaise(row.amountPaise)}</span></span>)}</dd></div>
        <div><dt className="text-xs text-muted-foreground">Recorded sale total</dt><dd className="font-semibold tabular-nums">{formatPaise(lines.reduce((total, line) => total + line.amountPaise, 0))}</dd></div>
      </dl>
      <ReportTable caption="Sale items" columns={["Brand", "Model", "Variant and colour", "IMEI", { label: "Recorded amount", number: true },
        { label: "Purchase cost incl. GST", number: true }, { label: "Profit / loss", number: true }]}>
        {lines.map((line) => <tr key={line.id}>
          <td>{line.brand ?? <Unavailable />}</td><td>{line.model ?? <Unavailable />}</td>
          <td>{[line.variant, line.colour].filter(Boolean).join(" · ") || <Unavailable />}</td>
          <td className="font-mono text-xs">{[line.imei1, line.imei2].filter(Boolean).join(" / ") || <Unavailable />}</td>
          <td data-number>{formatPaise(line.amountPaise)}</td>
          <td data-number>{line.costPaise === null ? <Unavailable /> : formatPaise(line.costPaise)}</td>
          <td data-number>{line.costPaise === null ? <Unavailable /> : <ProfitAmount paise={line.amountPaise - line.costPaise} />}</td>
        </tr>)}
      </ReportTable>
      {sale.planId && <Link className={buttonVariants({ variant: "outline" })} href={"/emis/" + sale.planId}>Open EMI plan</Link>}
    </div>
  );
}
