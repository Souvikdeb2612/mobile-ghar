import { notFound } from "next/navigation";
import { PageHeader } from "@/components/page";
import { ReportTable, Unavailable } from "@/components/report-table";
import { formatPlainDate } from "@/lib/dates";
import { formatPaise } from "@/lib/money";
import { supplierReviewReason } from "@/lib/supplier-review";
import { getDb } from "@/server/db";
import { reportSupplierVoucher } from "@/server/services/reports";
import { requirePermission } from "@/server/session";

export default async function SupplierVoucherPage({ params }: PageProps<"/reports/purchases/[id]">) {
  await requirePermission("viewReports");
  const id = Number((await params).id);
  if (!Number.isInteger(id) || id < 1 || id > 2147483647) notFound();
  const result = await reportSupplierVoucher(getDb(), id);
  if (!result) notFound();
  const { voucher, company } = result;

  return (
    <div className="space-y-5">
      <PageHeader title={"Purchase " + (voucher.voucherNo || "voucher")} back={{ href: "/reports?view=purchases", label: "Purchase reports" }}
        description={company + " · " + formatPlainDate(voucher.voucherDate)} />
      <dl className="panel grid gap-4 p-4 sm:grid-cols-4">
        <div><dt className="text-xs text-muted-foreground">Supplier</dt><dd>{voucher.supplier || <Unavailable />}</dd></div>
        <div><dt className="text-xs text-muted-foreground">Supplier reference</dt><dd>{voucher.supplierReference ?? <Unavailable />}</dd></div>
        <div><dt className="text-xs text-muted-foreground">Invoice total</dt><dd className="font-semibold tabular-nums">{voucher.invoicePaise === null ? <Unavailable /> : formatPaise(voucher.invoicePaise)}</dd></div>
        <div><dt className="text-xs text-muted-foreground">Status</dt><dd>{voucher.status === "saved" ? "Synced" : voucher.status === "cancelled" ? "Cancelled" : "Needs review"}</dd></div>
      </dl>
      {voucher.issue && <p className="rounded-lg border p-3 text-sm text-muted-foreground">{supplierReviewReason(voucher.issue, voucher.items)}</p>}
      <ReportTable caption="Supplier voucher items" columns={["Item", { label: "Quantity", number: true }, { label: "Rate", number: true }, { label: "Recorded value", number: true }, "IMEI"]}>
        {voucher.items.map((item, index) => <tr key={index}>
          <td>{item.name || <Unavailable />}</td>
          <td data-number>{item.quantity?.toLocaleString("en-IN") ?? <Unavailable />}</td>
          <td data-number>{item.ratePaise === null ? <Unavailable /> : formatPaise(item.ratePaise)}</td>
          <td data-number>{item.amountPaise === null ? <Unavailable /> : formatPaise(item.amountPaise)}</td>
          <td className="font-mono text-xs">{item.imeis.join(" / ") || <Unavailable />}</td>
        </tr>)}
        {voucher.items.length === 0 && <tr><td colSpan={5} className="text-muted-foreground">No item lines were supplied by Tally.</td></tr>}
      </ReportTable>
    </div>
  );
}
