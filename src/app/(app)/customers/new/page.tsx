import Link from "next/link";
import { PageHeader } from "@/components/page";
import { todayIST } from "@/lib/dates";
import { Alert } from "@/components/ui/alert";
import { Button, buttonVariants } from "@/components/ui/button";
import { Input, Label } from "@/components/ui/input";
import { can } from "@/lib/permissions";
import { formatMobile, normaliseMobile } from "@/lib/phone";
import { getDb } from "@/server/db";
import { findCustomerByMobile } from "@/server/services/customers";
import { listEntries } from "@/server/services/reference";
import { requirePermission } from "@/server/session";
import { NewCustomerForm } from "../forms";

export const metadata = { title: "New customer or sale" };

export default async function NewCustomerPage({ searchParams }: PageProps<"/customers/new">) {
  const user = await requirePermission("editRecords");
  const sp = await searchParams;
  const raw = typeof sp.mobile === "string" ? sp.mobile : "";
  const mobile = raw ? normaliseMobile(raw) : null;
  const db = getDb();
  const existing = mobile ? await findCustomerByMobile(db, mobile) : null;

  return (
    <div className="mx-auto max-w-3xl">
      <PageHeader title="New customer or sale" back={{ href: "/customers", label: "Customers" }} />
      {!mobile ? (
        <form className="panel space-y-4 p-4 md:p-5">
          <div>
            <h2 className="text-lg font-semibold tracking-tight">Check for an existing customer</h2>
            <p className="mt-1 text-sm text-muted-foreground">Enter their mobile number to find an existing record or create a new one.</p>
          </div>
          {raw && <Alert tone="danger">Enter a 10-digit Indian mobile number, e.g. 90000 12345.</Alert>}
          <div className="space-y-1.5">
            <Label htmlFor="mobile">Mobile number</Label>
            <Input id="mobile" name="mobile" type="tel" inputMode="tel" defaultValue={raw} autoFocus required />
          </div>
          <Button type="submit" size="lg">
            Continue
          </Button>
        </form>
      ) : existing ? (
        <div className="panel space-y-4 p-4 md:p-5">
          <Alert tone="info" title={`${formatMobile(mobile)} belongs to ${existing.name}`}>
            {existing.archivedAt ? "Their record is archived. Ask the admin to restore it before adding a purchase." : "Add the new purchase to their record so their history stays in one place."}
          </Alert>
          <div className="flex flex-wrap gap-2">
            {!existing.archivedAt && (
              <Link href={`/customers/${existing.id}/purchases/new`} className={buttonVariants({ size: "lg" })}>
                Add purchase for {existing.name}
              </Link>
            )}
            <Link href={`/customers/${existing.id}`} className={buttonVariants({ variant: "outline", size: "lg" })}>
              Open customer
            </Link>
          </div>
        </div>
      ) : (
        <NewCustomerForm
          mobile={mobile}
          brands={await listEntries(db, "brand")}
          lenders={await listEntries(db, "lender")}
          isAdmin={can(user.role, "archive")}
          today={todayIST()}
        />
      )}
    </div>
  );
}
