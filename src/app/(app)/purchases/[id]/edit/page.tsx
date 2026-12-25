import { notFound } from "next/navigation";
import { PageHeader } from "@/components/page";
import { customerLabel } from "@/lib/customer-name";
import { todayIST } from "@/lib/dates";
import { Alert } from "@/components/ui/alert";
import { getDb } from "@/server/db";
import { getPurchaseWithPlan } from "@/server/services/purchases";
import { listEntries } from "@/server/services/reference";
import { requirePermission } from "@/server/session";
import { PurchaseForm } from "../../../customers/forms";

export const metadata = { title: "Edit purchase" };

export default async function EditPurchasePage({ params }: PageProps<"/purchases/[id]/edit">) {
  await requirePermission("editRecords");
  const { id } = await params;
  const db = getDb();
  const row = /^\d+$/.test(id) ? await getPurchaseWithPlan(db, Number(id)) : null;
  if (!row) notFound();
  const { purchase, plan } = row;
  const [brands, lenders] = await Promise.all([listEntries(db, "brand", { includeInactive: true }), listEntries(db, "lender", { includeInactive: true })]);
  // Keep inactive entries only when this purchase already uses them.
  const keep = <T extends { id: number; active: boolean }>(list: T[], current: number | null) => list.filter((e) => e.active || e.id === current);
  return (
    <div className="mx-auto max-w-3xl">
      <PageHeader title={`Edit bill ${purchase.billNo}`} back={{ href: `/customers/${purchase.customerId}#purchase-${purchase.id}`, label: customerLabel(row.customerName) }} />
      {purchase.archivedAt || row.customerArchivedAt ? (
        <Alert tone="warning">This record is archived. Ask the admin to restore it before editing.</Alert>
      ) : (
        <>
          {plan && plan.paidAmountPaise > 0 && (
            <Alert tone="info" className="mb-4">
              To record EMI payments, use “Update paid amount” on the customer or EMI page. Changing the amount paid here also works.
            </Alert>
          )}
          <PurchaseForm
            customerId={purchase.customerId}
            purchase={purchase}
            plan={plan}
            brands={keep(brands, purchase.brandId)}
            lenders={keep(lenders, purchase.lenderId)}
            today={todayIST()}
          />
        </>
      )}
    </div>
  );
}
