import Link from "next/link";
import { notFound } from "next/navigation";
import { ActionButton } from "@/components/form";
import { DefinitionList, PageHeader } from "@/components/page";
import { DueBadge, MessageStatus } from "@/components/status";
import { Alert } from "@/components/ui/alert";
import { Badge } from "@/components/ui/badge";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { customerLabel } from "@/lib/customer-name";
import { formatDateTime, formatPlainDate, formatRelativeDay, istDateOf, todayIST } from "@/lib/dates";
import { balancePaise, emiSchedule, instalmentsPaid, totalPayablePaise } from "@/lib/emi";
import { formatPaise } from "@/lib/money";
import { can } from "@/lib/permissions";
import { formatMobile } from "@/lib/phone";
import { cn } from "@/lib/utils";
import { getDb } from "@/server/db";
import { getPlanDetail } from "@/server/services/emis";
import { describePurchase } from "@/server/services/purchases";
import { requirePermission } from "@/server/session";
import { archivePlanAction, reopenPlanAction, sendReminderAction } from "../actions";
import { ClosePlanForm, UpdatePaidForm } from "../emi-forms";

export const metadata = { title: "EMI plan" };

const STATE_LABEL = { advance: "Paid in advance", paid: "Paid", overdue: "Overdue", due_today: "Due today", upcoming: "Upcoming" } as const;
const KIND_LABEL = { first: "Automatic", second: "On due date", manual: "Sent by staff" } as const;

export default async function EmiPlanPage({ params }: PageProps<"/emis/[id]">) {
  const user = await requirePermission("view");
  const { id } = await params;
  const detail = /^\d+$/.test(id) ? await getPlanDetail(getDb(), Number(id)) : null;
  if (!detail) notFound();
  const { plan, customer, purchase } = detail;
  const today = todayIST();
  const isAdmin = can(user.role, "archive");
  const archived = Boolean(plan.archivedAt || purchase.archivedAt || customer.archivedAt);
  const canRemind = plan.status === "active" && !archived && !customer.optedOutAt && customer.remindersOptIn && Boolean(customer.name);

  return (
    <div className="space-y-5">
      <PageHeader
        title={`EMI plan · ${describePurchase({ brandName: detail.brandName, model: purchase.model, variant: purchase.variant })}`}
        back={{ href: `/customers/${customer.id}#purchase-${purchase.id}`, label: customerLabel(customer.name) }}
        description={
          <span className="flex flex-wrap items-center gap-2">
            <span>
              <Link href={`/customers/${customer.id}#purchase-${purchase.id}`} className="font-medium text-primary underline-offset-4 hover:underline">
                {customerLabel(customer.name)}
              </Link>{" "}
              · {formatMobile(customer.mobile)} · {detail.lenderName}
            </span>
            <DueBadge nextDueDate={plan.nextDueDate} today={today} status={plan.status} />
            {plan.archivedAt && <Badge tone="danger">Archived</Badge>}
          </span>
        }
        actions={
          canRemind && (
            <ActionButton action={sendReminderAction} hidden={{ planId: plan.id }} variant="default" pendingText="Sending…">
              Send reminder
            </ActionButton>
          )
        }
      />
      {customer.optedOutAt && <Alert tone="warning">This customer opted out of WhatsApp messages, so no reminders are sent.</Alert>}
      {!customer.optedOutAt && !customer.remindersOptIn && plan.status === "active" && !archived && (
        <Alert tone="warning">
          {customer.remindersWithdrawnAt
            ? `This customer withdrew consent to EMI reminders on ${formatPlainDate(istDateOf(customer.remindersWithdrawnAt))}, so none are sent.`
            : "This customer hasn't agreed to EMI reminders on WhatsApp, so none are sent."}{" "}
          <Link href={`/customers/${customer.id}/edit`} className="font-medium underline underline-offset-4">
            Record their agreement
          </Link>{" "}
          once they agree.
        </Alert>
      )}
      {!customer.name && !customer.optedOutAt && plan.status === "active" && !archived && (
        <Alert tone="warning">
          This customer&apos;s name isn&apos;t added yet, so no reminders are sent.{" "}
          <Link href={`/customers/${customer.id}/edit`} className="font-medium underline underline-offset-4">
            Add the name
          </Link>
        </Alert>
      )}
      {plan.status === "closed" && (
        <Alert tone="info" title={`Closed${plan.closedAt ? ` on ${formatDateTime(plan.closedAt)}` : ""}`}>
          {plan.closeReason ?? "No reason recorded"}. No reminders are sent for closed plans.
        </Alert>
      )}

      <div className="grid gap-5 lg:grid-cols-[1.2fr_1fr]">
        <Card>
          <CardHeader>
            <CardTitle>Summary</CardTitle>
          </CardHeader>
          <CardContent className="space-y-4">
            <DefinitionList
              items={[
                ["EMI", `${formatPaise(plan.emiAmountPaise)} × ${plan.tenureMonths}${plan.advanceEmis ? `, of which ${plan.advanceEmis} paid in advance` : ""}`],
                ["Total payable", formatPaise(totalPayablePaise(plan))],
                ["Paid so far", `${formatPaise(plan.paidAmountPaise)} (${instalmentsPaid(plan)} of ${plan.tenureMonths} EMIs)`],
                ["Balance", formatPaise(balancePaise(plan))],
                ["Next due", plan.status === "active" && plan.nextDueDate ? formatPlainDate(plan.nextDueDate) : "—"],
                ["First EMI date", formatPlainDate(plan.firstDueDate)],
                ["Down payment", plan.downPaymentPaise !== null ? formatPaise(plan.downPaymentPaise) : null],
                ["Agreement or loan number", plan.agreementNo],
                ["Bill", `${purchase.billNo} · ${formatPlainDate(purchase.purchaseDate)} · ${formatPaise(purchase.amountPaise)}`],
              ]}
            />
            <p className="text-xs text-muted-foreground">
              Paid amount last updated {formatRelativeDay(plan.paidUpdatedAt)}
              {detail.paidUpdatedByName ? ` by ${detail.paidUpdatedByName}` : ""}. The shop can&apos;t see the lender&apos;s records, so this is only as current as the last update.
            </p>
            {plan.status === "active" && !archived && <UpdatePaidForm planId={plan.id} paidPaise={plan.paidAmountPaise} emiPaise={plan.emiAmountPaise} advanceEmis={plan.advanceEmis} />}
          </CardContent>
        </Card>

        <Card>
          <CardHeader>
            <CardTitle>Schedule</CardTitle>
          </CardHeader>
          <CardContent className="px-0 md:px-0">
            <ol className="divide-y text-sm">
              {emiSchedule(plan, today).map((row) => (
                <li key={row.n} className={cn("flex items-center justify-between gap-2 px-4 py-2 md:px-5", row.n === detail.nextInstalment && "bg-accent/50")}>
                  <span>
                    <span className="inline-block w-8 text-muted-foreground">{row.n}.</span>
                    {formatPlainDate(row.dueDate ?? purchase.purchaseDate)}
                  </span>
                  <span className="flex items-center gap-2">
                    {formatPaise(row.amountPaise)}
                    <Badge tone={row.state === "paid" || row.state === "advance" ? "success" : row.state === "overdue" ? "danger" : row.state === "due_today" ? "warning" : "neutral"}>
                      {STATE_LABEL[row.state]}
                      {row.partPaidPaise ? ` · ${formatPaise(row.partPaidPaise)} paid` : ""}
                    </Badge>
                  </span>
                </li>
              ))}
            </ol>
          </CardContent>
        </Card>
      </div>

      <Card>
        <CardHeader>
          <CardTitle>Reminders</CardTitle>
        </CardHeader>
        <CardContent>
          {detail.reminders.length === 0 ? (
            <p className="text-sm text-muted-foreground">
              {customer.optedOutAt
                ? "No reminders: the customer opted out."
                : !customer.remindersOptIn
                  ? "No reminders yet. None go out until the customer agrees to them."
                  : !customer.name
                    ? "No reminders yet. None go out until the customer's name is added."
                  : "No reminders yet. They go out automatically before each due date."}
            </p>
          ) : (
            <ul className="divide-y">
              {detail.reminders.map((r) => (
                <li key={r.id} className="flex flex-wrap items-center justify-between gap-2 py-2 text-sm">
                  <span>
                    EMI {r.instalmentNo} due {formatPlainDate(r.dueDate)}
                    <span className="text-muted-foreground"> · {KIND_LABEL[r.kind]}{r.createdByName ? ` (${r.createdByName})` : ""}</span>
                  </span>
                  <span className="flex items-center gap-2 text-xs text-muted-foreground">
                    {formatDateTime(r.createdAt)}
                    {r.status && <MessageStatus status={r.status} reason={r.errorCode} />}
                  </span>
                </li>
              ))}
            </ul>
          )}
        </CardContent>
      </Card>

      {isAdmin && (
        <Card>
          <CardHeader>
            <CardTitle>Admin</CardTitle>
          </CardHeader>
          <CardContent className="space-y-4">
            {plan.status === "active" ? (
              <ClosePlanForm planId={plan.id} />
            ) : (
              <ActionButton action={reopenPlanAction} hidden={{ planId: plan.id }}>
                Reopen plan
              </ActionButton>
            )}
            <div>
              <ActionButton
                action={archivePlanAction}
                hidden={{ planId: plan.id, archive: plan.archivedAt ? 0 : 1 }}
                confirm={plan.archivedAt ? undefined : "Archive this plan? It is hidden from lists and gets no reminders, but it is kept."}
                variant="ghost"
              >
                {plan.archivedAt ? "Restore plan" : "Archive plan"}
              </ActionButton>
            </div>
            <p className="text-xs text-muted-foreground">
              <Link href={`/activity?customer=${customer.id}&type=emi_plan`} className="underline">
                See every change to this customer&apos;s EMI plans
              </Link>
            </p>
          </CardContent>
        </Card>
      )}
    </div>
  );
}
