import { notFound } from "next/navigation";
import { PageHeader } from "@/components/page";
import { customerLabel } from "@/lib/customer-name";
import { todayIST } from "@/lib/dates";
import { Alert } from "@/components/ui/alert";
import { formatMobile } from "@/lib/phone";
import { getDb } from "@/server/db";
import { getCustomer } from "@/server/services/customers";
import { listEntries } from "@/server/services/reference";
import { requirePermission } from "@/server/session";
import { PurchaseForm } from "../../../forms";

export const metadata = { title: "Add purchase" };

export default async function NewPurchasePage({ params, searchParams }: PageProps<"/customers/[id]/purchases/new">) {
  await requirePermission("editRecords");
  const { id } = await params;
  const sp = await searchParams;
  const redeemCard = typeof sp.redeemCard === "string" && sp.redeemCard.trim() ? sp.redeemCard.trim() : undefined;
  const redeemPrice = typeof sp.redeemPrice === "string" && sp.redeemPrice.trim() ? sp.redeemPrice.trim() : undefined;
  const db = getDb();
  const customer = /^\d+$/.test(id) ? await getCustomer(db, Number(id)) : null;
  if (!customer) notFound();
  return (
    <div className="mx-auto max-w-3xl">
      <PageHeader
        title="Add purchase"
        description={
          <>
            {customerLabel(customer.name)} · {formatMobile(customer.mobile)}
            {redeemCard && <span className="block">After you add it, you&apos;ll go back to redeeming voucher {redeemCard}.</span>}
          </>
        }
        back={{ href: `/customers/${customer.id}`, label: customerLabel(customer.name) }}
      />
      {customer.archivedAt ? (
        <Alert tone="warning">This customer is archived. Ask the admin to restore the record first.</Alert>
      ) : (
        <PurchaseForm billingMobile={customer.optedOutAt || customer.offersWithdrawnAt || customer.offersOptIn ? undefined : customer.mobile} customerId={customer.id} redeemCard={redeemCard} redeemPrice={redeemPrice} brands={await listEntries(db, "brand")} lenders={await listEntries(db, "lender")} today={todayIST()} />
      )}
    </div>
  );
}
