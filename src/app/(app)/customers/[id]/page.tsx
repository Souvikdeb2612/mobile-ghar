import { Pencil, Phone, Plus, Smartphone } from "lucide-react";
import { ClearParam } from "@/components/clear-param";
import Link from "next/link";
import { notFound } from "next/navigation";
import { PersonAvatar } from "@/components/brand";
import { ActionButton } from "@/components/form";
import { DefinitionList, EmptyState, PageHeader } from "@/components/page";
import { DueBadge, MessageStatus, VoucherStatus } from "@/components/status";
import { Alert } from "@/components/ui/alert";
import { Badge } from "@/components/ui/badge";
import { buttonVariants } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { describeAction } from "@/lib/activity-labels";
import { customerLabel } from "@/lib/customer-name";
import { formatDateTime, formatPlainDate, formatRelativeDay, istDateOf, todayIST } from "@/lib/dates";
import { balancePaise, instalmentsPaid } from "@/lib/emi";
import { formatImei } from "@/lib/imei";
import { formatPaise } from "@/lib/money";
import { can } from "@/lib/permissions";
import { formatMobile } from "@/lib/phone";
import { LANGUAGES } from "@/lib/schemas";
import { effectiveVoucherStatus } from "@/lib/vouchers";
import { getDb } from "@/server/db";
import { getCustomerDetail, lastRemindersForPlans } from "@/server/services/customers";
import { customerPayments } from "@/server/services/payments";
import { describePurchase } from "@/server/services/purchases";
import { getSetting } from "@/server/settings";
import { requirePermission } from "@/server/session";
import { sendReminderAction, archivePlanAction } from "../../emis/actions";
import { UpdatePaidForm } from "../../emis/emi-forms";
import { archiveCustomerAction, archivePurchaseAction } from "../actions";
import { PaymentSplit } from "./payment-split";

export async function generateMetadata({ params }: PageProps<"/customers/[id]">) {
  const { id } = await params;
  return { title: `Customer ${id}` };
}

export default async function CustomerPage({ params, searchParams }: PageProps<"/customers/[id]">) {
  const user = await requirePermission("view");
  const { id } = await params;
  const sp = await searchParams;
  const isAdmin = can(user.role, "archive");
  const canViewActivity = can(user.role, "viewActivity");
  const db = getDb();
  const detail = /^\d+$/.test(id) ? await getCustomerDetail(db, Number(id), { withActivity: canViewActivity, withArchived: isAdmin }) : null;
  if (!detail) notFound();
  const { customer: c } = detail;
  const today = todayIST();
  const [rewards, lastReminders, payments] = await Promise.all([
    getSetting(db, "rewards"),
    lastRemindersForPlans(db, detail.purchases.flatMap((p) => (p.plan ? [p.plan.plan.id] : []))),
    customerPayments(db, c.id, detail.purchases),
  ]);
  const archived = Boolean(c.archivedAt);

  return (
    <div className="space-y-5">
      <PageHeader
        title={<span className="flex items-center gap-3"><PersonAvatar name={c.name} className="size-11 text-sm" /><span className="min-w-0">{customerLabel(c.name)}</span></span>}
        back={{ href: "/customers", label: "Customers" }}
        description={
          <span className="flex flex-wrap items-center gap-2">
            <a href={`tel:${c.mobile}`} className="inline-flex items-center gap-1.5 font-medium text-primary underline-offset-4 hover:underline">
              <Phone className="size-3.5" aria-hidden /> {formatMobile(c.mobile)}
            </a>
            <Badge>{LANGUAGES[c.language]}</Badge>
            {c.remindersOptIn && !c.optedOutAt && <Badge tone="teal">Reminders: yes</Badge>}
            {c.offersOptIn && !c.optedOutAt && <Badge tone="teal">Offers: yes</Badge>}
            {c.optedOutAt && <Badge tone="warning">Opted out</Badge>}
            {archived && <Badge tone="danger">Archived</Badge>}
          </span>
        }
        actions={
          !archived ? (
            <>
              <Link href={`/customers/${c.id}/purchases/new`} className={buttonVariants()}>
                <Plus aria-hidden /> Add purchase
              </Link>
              <Link href={`/customers/${c.id}/edit`} className={buttonVariants({ variant: "outline" })}>
                <Pencil aria-hidden /> Edit
              </Link>
              {isAdmin && (
                <ActionButton action={archiveCustomerAction} hidden={{ id: c.id, archive: 1 }} confirm={`Archive ${c.name ?? "this customer"}? Their record is hidden from lists and search but kept.`} variant="ghost" size="sm">
                  Archive
                </ActionButton>
              )}
            </>
          ) : (
            isAdmin && (
              <ActionButton action={archiveCustomerAction} hidden={{ id: c.id, archive: 0 }} variant="outline">
                Restore customer
              </ActionButton>
            )
          )
        }
      />

      {sp.saved === "1" && <Alert tone="success">Saved.<ClearParam name="saved" /></Alert>}
      {!c.name && !archived && (
        <Alert tone="warning" title="Name not added">
          The Tally bill had this mobile number but no buyer name. No WhatsApp messages are sent until the name is added.{" "}
          <Link href={`/customers/${c.id}/edit`} className="font-medium underline underline-offset-4">
            Add the name
          </Link>
        </Alert>
      )}
      {c.optedOutAt && (
        <Alert tone="warning" title={`Opted out on ${formatDateTime(c.optedOutAt)}`}>
          {c.optOutReason ?? "No reason recorded"}. No WhatsApp messages are sent to this customer.
        </Alert>
      )}

      <nav className="view-tabs" aria-label="Customer sections">
        <a href="#purchases" className="view-tab">Purchases ({detail.purchases.length})</a>
        <a href="#profile" className="view-tab">Profile</a>
        <a href="#vouchers" className="view-tab">Vouchers ({detail.vouchers.length})</a>
        <a href="#messages" className="view-tab">WhatsApp</a>
        {canViewActivity && <a href="#activity" className="view-tab">Activity</a>}
      </nav>

      <section id="purchases" className="space-y-3" aria-labelledby="purchases-heading">
        <h2 id="purchases-heading" className="text-lg font-semibold">
          Purchases
        </h2>
        {payments && <PaymentSplit data={payments} canEdit={!archived} />}
        {detail.purchases.length === 0 && (
          <EmptyState title="No purchases yet" action={!archived && <Link href={`/customers/${c.id}/purchases/new`} className={buttonVariants()}>Add purchase</Link>} />
        )}
        {detail.purchases.map((p) => {
          const plan = p.plan?.plan;
          // One card per bill, so a bill with several items offers it once.
          const billHasCard = detail.vouchers.some((v) => v.status !== "cancelled" && v.issueBillNo === p.billNo);
          const canIssue = !billHasCard && !p.archivedAt && !archived && (p.paymentType === "cash" || rewards.financePurchasesEarn);
          const last = plan ? lastReminders.get(plan.id) : undefined;
          return (
            <Card key={p.id} id={`purchase-${p.id}`}>
              <CardHeader>
                <div className="flex min-w-0 items-start gap-3">
                  <span className="grid size-9 shrink-0 place-items-center rounded-lg bg-accent text-primary">
                    <Smartphone className="size-4" aria-hidden />
                  </span>
                  <div className="min-w-0 [overflow-wrap:anywhere]">
                    <CardTitle>
                      {describePurchase(p)}
                      {p.colour ? <span className="font-normal text-muted-foreground"> · {p.colour}</span> : null}
                    </CardTitle>
                    <p className="mt-0.5 text-sm text-muted-foreground">
                      Bill {p.billNo} · {formatPlainDate(p.purchaseDate)} · {formatPaise(p.amountPaise)} · {p.paymentType === "finance" ? `Finance (${p.lenderName})` : "Cash"}
                    </p>
                  </div>
                </div>
                <div className="flex flex-wrap gap-2">
                  {p.archivedAt && <Badge tone="danger">Archived</Badge>}
                  {!p.archivedAt && !archived && (
                    <Link href={`/purchases/${p.id}/edit`} className={buttonVariants({ variant: "ghost", size: "sm" })}>
                      Edit
                    </Link>
                  )}
                  {isAdmin && (
                    <ActionButton
                      action={archivePurchaseAction}
                      hidden={{ id: p.id, archive: p.archivedAt ? 0 : 1 }}
                      confirm={p.archivedAt ? undefined : `Archive bill ${p.billNo}? It is hidden but kept.`}
                      variant="ghost"
                      size="sm"
                    >
                      {p.archivedAt ? "Restore" : "Archive"}
                    </ActionButton>
                  )}
                </div>
              </CardHeader>
              <CardContent className="space-y-4">
                {(p.imei1 || p.imei2) && (
                  <p className="font-mono text-sm tabular-nums">
                    IMEI {formatImei(p.imei1)}
                    {p.imei2 && <span className="block">IMEI 2 {formatImei(p.imei2)}</span>}
                  </p>
                )}

                {p.voucher ? (
                  <Link href={`/rewards/${p.voucher.id}`} className="flex flex-wrap items-center gap-2 text-sm hover:underline">
                    VIP card {p.voucher.cardNo}
                    {p.voucher.amountPaise !== null && `: ${formatPaise(p.voucher.amountPaise)}`}
                    <VoucherStatus status={effectiveVoucherStatus(p.voucher, today)} />
                    {p.voucher.status === "active" && <span className="text-muted-foreground">valid until {formatPlainDate(p.voucher.expiresOn)}</span>}
                  </Link>
                ) : canIssue ? (
                  <Link href={`/rewards/issue?purchaseId=${p.id}`} className={buttonVariants({ variant: "secondary", size: "sm" })}>
                    Issue VIP card
                  </Link>
                ) : null}

                {p.paymentType === "finance" && !plan && (
                  <Alert tone="warning">EMI details are missing, so no reminders can be sent. Edit the purchase to add them.</Alert>
                )}

                {plan && (
                  <div className="space-y-3 rounded-lg bg-muted/60 p-3">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <p className="font-medium">
                        EMI {formatPaise(plan.emiAmountPaise)} × {plan.tenureMonths}
                        <span className="font-normal text-muted-foreground">
                          {plan.advanceEmis ? ` (${plan.advanceEmis} in advance)` : ""} · {p.plan!.lenderName}{plan.agreementNo ? ` · ${plan.agreementNo}` : ""}</span>
                      </p>
                      <DueBadge nextDueDate={plan.nextDueDate} today={today} status={plan.status} />
                    </div>
                    <dl className="grid grid-cols-2 gap-3 text-sm sm:grid-cols-4">
                      <div>
                        <dt className="text-xs text-muted-foreground">Next due</dt>
                        <dd className="font-semibold">{plan.status === "active" && plan.nextDueDate ? formatPlainDate(plan.nextDueDate) : "—"}</dd>
                      </div>
                      <div>
                        <dt className="text-xs text-muted-foreground">Paid</dt>
                        <dd className="font-semibold">
                          {formatPaise(plan.paidAmountPaise)} <span className="font-normal text-muted-foreground">({instalmentsPaid(plan)} of {plan.tenureMonths})</span>
                        </dd>
                      </div>
                      <div>
                        <dt className="text-xs text-muted-foreground">Balance</dt>
                        <dd className="font-semibold">{formatPaise(balancePaise(plan))}</dd>
                      </div>
                      <div>
                        <dt className="text-xs text-muted-foreground">Last reminder</dt>
                        <dd className="font-semibold">{last ? formatRelativeDay(last.createdAt) : "None"}</dd>
                      </div>
                    </dl>
                    <p className="text-xs text-muted-foreground">
                      Paid amount last updated {formatRelativeDay(plan.paidUpdatedAt)}
                      {p.plan!.paidUpdatedByName ? ` by ${p.plan!.paidUpdatedByName}` : ""}. The lender doesn&apos;t share payments, so this is only as current as the last update.
                    </p>
                    {plan.status === "active" && !plan.archivedAt && !p.archivedAt && !c.optedOutAt && !archived && !c.remindersOptIn && (
                      <p className="text-sm text-muted-foreground">
                        No reminders: the customer hasn&apos;t agreed to EMI reminders on WhatsApp.{" "}
                        <Link href={`/customers/${c.id}/edit`} className="font-medium underline underline-offset-4">
                          Record their agreement
                        </Link>
                      </p>
                    )}
                    <div className="flex flex-wrap gap-2">
                      {plan.status === "active" && !plan.archivedAt && !p.archivedAt && !c.optedOutAt && c.remindersOptIn && c.name && !archived && (
                        <ActionButton action={sendReminderAction} hidden={{ planId: plan.id }} variant="default" size="sm" pendingText="Sending…">
                          Send reminder
                        </ActionButton>
                      )}
                      <Link href={`/emis/${plan.id}`} className={buttonVariants({ variant: "outline", size: "sm" })}>
                        Schedule and history
                      </Link>
                      {isAdmin && (
                        <ActionButton action={archivePlanAction} hidden={{ planId: plan.id, archive: plan.archivedAt ? 0 : 1 }} variant="ghost" size="sm">
                          {plan.archivedAt ? "Restore plan" : "Archive plan"}
                        </ActionButton>
                      )}
                    </div>
                    {plan.status === "active" && !plan.archivedAt && !archived && (
                      <details className="rounded-md border bg-card p-3">
                        <summary className="cursor-pointer text-sm font-medium">Update paid amount</summary>
                        <div className="mt-3">
                          <UpdatePaidForm planId={plan.id} paidPaise={plan.paidAmountPaise} emiPaise={plan.emiAmountPaise} advanceEmis={plan.advanceEmis} />
                        </div>
                      </details>
                    )}
                  </div>
                )}
              </CardContent>
            </Card>
          );
        })}
      </section>

      <Card id="profile">
        <CardHeader>
          <CardTitle>Profile</CardTitle>
        </CardHeader>
        <CardContent>
          <DefinitionList
            items={[
              ["Alternate mobile", c.altMobile ? formatMobile(c.altMobile) : null],
              ["Date of birth", c.dob ? formatPlainDate(c.dob) : null],
              ["Message language", LANGUAGES[c.language]],
              [
                "EMI reminders on WhatsApp",
                c.remindersOptIn
                  ? `Agreed ${c.remindersOptInAt ? formatPlainDate(istDateOf(c.remindersOptInAt)) : ""} (${c.remindersOptInSource ?? "no source"})`
                  : c.remindersWithdrawnAt
                    ? `Withdrawn ${formatPlainDate(istDateOf(c.remindersWithdrawnAt))}, so no EMI reminders are sent`
                    : "Not agreed, so no EMI reminders are sent",
              ],
              [
                "Offers on WhatsApp",
                c.offersOptIn
                  ? `Agreed ${c.offersOptInAt ? formatPlainDate(istDateOf(c.offersOptInAt)) : ""} (${c.offersOptInSource ?? "no source"})`
                  : c.offersWithdrawnAt
                    ? `Withdrawn ${formatPlainDate(istDateOf(c.offersWithdrawnAt))}`
                    : "Not agreed",
              ],
              ["Address", c.address ? <span className="whitespace-pre-line">{c.address}</span> : null],
              ["Notes", c.notes ? <span className="whitespace-pre-line">{c.notes}</span> : null],
            ]}
          />
        </CardContent>
      </Card>

      <Card id="vouchers">
        <CardHeader>
          <CardTitle>Vouchers</CardTitle>
        </CardHeader>
        <CardContent>
          {detail.vouchers.length === 0 ? (
            <p className="text-sm text-muted-foreground">No VIP cards yet. Use Issue VIP card on the purchase the card is given with.</p>
          ) : (
            <ul className="divide-y">
              {detail.vouchers.map((v) => (
                <li key={v.id}>
                  <Link href={`/rewards/${v.id}`} className="flex flex-wrap items-center justify-between gap-2 py-2 hover:underline">
                    <span className="text-sm">
                      <span className="font-medium">{v.cardNo}</span>
                      {v.amountPaise !== null && ` · ${formatPaise(v.amountPaise)}`} · from bill {v.issueBillNo}
                      {v.redeemedBillNo && ` · used on bill ${v.redeemedBillNo}`}
                    </span>
                    <span className="flex items-center gap-2 text-xs text-muted-foreground">
                      until {formatPlainDate(v.expiresOn)} <VoucherStatus status={effectiveVoucherStatus(v, today)} />
                    </span>
                  </Link>
                </li>
              ))}
            </ul>
          )}
        </CardContent>
      </Card>

      <Card id="messages">
        <CardHeader>
          <CardTitle>WhatsApp messages</CardTitle>
        </CardHeader>
        <CardContent>
          {detail.messages.length === 0 ? (
            <p className="text-sm text-muted-foreground">No messages yet.</p>
          ) : (
            <ul className="divide-y">
              {detail.messages.map((m) => (
                <li key={m.id} className="flex flex-wrap items-center justify-between gap-2 py-2 text-sm">
                  <span>
                    {m.category === "utility" ? "EMI reminder" : "Offer"} <span className="text-muted-foreground">({m.templateName}, {LANGUAGES[m.language]})</span>
                  </span>
                  <span className="flex items-center gap-2 text-xs text-muted-foreground">
                    {formatDateTime(m.sentAt ?? m.createdAt)} <MessageStatus status={m.status} reason={m.errorCode} />
                  </span>
                </li>
              ))}
            </ul>
          )}
        </CardContent>
      </Card>

      {canViewActivity && (
        <Card id="activity">
          <CardHeader>
            <CardTitle>Recent activity</CardTitle>
            <Link href={`/activity?customer=${c.id}`} className="text-sm text-primary hover:underline">
              All activity
            </Link>
          </CardHeader>
          <CardContent>
            {detail.activity.length === 0 ? (
              <p className="text-sm text-muted-foreground">Nothing recorded yet.</p>
            ) : (
              <ul className="divide-y">
                {detail.activity.map((a) => (
                  <li key={a.id} className="flex flex-wrap justify-between gap-2 py-2 text-sm">
                    <span>{describeAction(a.action)}</span>
                    <span className="text-xs text-muted-foreground">
                      {a.actorName ?? "System"} · {formatDateTime(a.createdAt)}
                    </span>
                  </li>
                ))}
              </ul>
            )}
          </CardContent>
        </Card>
      )}
    </div>
  );
}
