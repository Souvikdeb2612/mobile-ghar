import { notFound } from "next/navigation";
import { PageHeader } from "@/components/page";
import { Alert } from "@/components/ui/alert";
import { customerLabel } from "@/lib/customer-name";
import { can } from "@/lib/permissions";
import { getDb } from "@/server/db";
import { getCustomer } from "@/server/services/customers";
import { requirePermission } from "@/server/session";
import { EditCustomerForm } from "../../forms";

export const metadata = { title: "Edit customer" };

export default async function EditCustomerPage({ params }: PageProps<"/customers/[id]/edit">) {
  const user = await requirePermission("editRecords");
  const { id } = await params;
  const customer = /^\d+$/.test(id) ? await getCustomer(getDb(), Number(id)) : null;
  if (!customer) notFound();
  return (
    <div className="mx-auto max-w-3xl">
      <PageHeader title={customer.name ? `Edit ${customer.name}` : "Add the customer's name"} back={{ href: `/customers/${customer.id}`, label: customerLabel(customer.name) }} />
      {customer.archivedAt ? (
        <Alert tone="warning">This customer is archived. Ask the admin to restore the record before editing.</Alert>
      ) : (
        <EditCustomerForm customer={customer} isAdmin={can(user.role, "archive")} />
      )}
    </div>
  );
}
