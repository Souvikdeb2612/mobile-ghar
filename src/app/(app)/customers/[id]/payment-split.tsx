import Link from "next/link";
import { Alert } from "@/components/ui/alert";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { formatPlainDate } from "@/lib/dates";
import { formatPaise } from "@/lib/money";
import type { SplitLine } from "@/lib/payment-split";
import type { CustomerPayments } from "@/server/services/payments";

/** "Cash ₹3,000 · UPI Debtor ₹2,000", each ledger kept on one line with its amount. */
function Breakdown({ items }: { items: string[] }) {
  return items.map((item, i) => (
    <span key={i}>
      {i > 0 && " · "}
      <span className="whitespace-nowrap">{item}</span>
    </span>
  ));
}

const list = (names: string[]) =>
  names.length <= 1 ? (names[0] ?? "") : `${names.slice(0, -1).join(", ")} and ${names.at(-1)}`;

/** Finance against what the customer paid, from the Tally journals that settle their ledger. */
export function PaymentSplit({ data, canEdit }: { data: CustomerPayments; canEdit: boolean }) {
  const { totals, journals, ledgers, lenderNames, recordedAsCash } = data;
  const readable = ledgers.filter((l) => !l.shared);
  const companies = new Set(ledgers.map((l) => l.company));
  const ledgerNames = list(readable.map((l) => `“${l.ledger}”` + (companies.size > 1 ? ` (${l.company})` : "")));
  const lineLabel = (line: SplitLine) =>
    line.kind === "finance" ? lenderNames.get(line.lenderId!) ?? line.ledger : line.ledger;

  return (
    <Card id="payments" aria-labelledby="payments-heading">
      <CardHeader>
        <div className="min-w-0 [overflow-wrap:anywhere]">
          <CardTitle id="payments-heading">Finance and cash</CardTitle>
          <CardDescription>
            {readable.length
              ? <>From Tally journals for the ledger {ledgerNames}.</>
              : "These bills were made out to a Tally ledger that other customers' bills use too."}
          </CardDescription>
        </div>
      </CardHeader>
      <CardContent className="space-y-4">
        {readable.length > 0 && journals.length === 0 && (
          <p className="text-sm text-muted-foreground">
            No journal for this ledger has come from Tally yet. The split shows here after the billing PC syncs the journal that
            settles the bill, which needs the latest Windows connector.
          </p>
        )}

        {journals.length > 0 && (
          <dl className="grid grid-cols-2 gap-3">
            <div className="rounded-lg bg-muted/60 p-3">
              <dt className="text-xs text-muted-foreground">Finance</dt>
              <dd className="text-xl font-semibold tabular-nums sm:text-2xl">{formatPaise(totals.financePaise)}</dd>
              <dd className="mt-0.5 text-xs text-muted-foreground [overflow-wrap:anywhere]">
                {totals.byLender.length
                  ? <Breakdown items={totals.byLender.map((l) => `${lenderNames.get(l.lenderId) ?? "Lender"} ${formatPaise(l.amountPaise)}`)} />
                  : "No finance"}
              </dd>
            </div>
            <div className="rounded-lg bg-muted/60 p-3">
              <dt className="text-xs text-muted-foreground">Paid by customer</dt>
              <dd className="text-xl font-semibold tabular-nums sm:text-2xl">{formatPaise(totals.paidPaise)}</dd>
              <dd className="mt-0.5 text-xs text-muted-foreground [overflow-wrap:anywhere]">
                {totals.paidBy.length ? <Breakdown items={totals.paidBy.map((p) => `${p.ledger} ${formatPaise(p.amountPaise)}`)} /> : "Nothing paid"}
              </dd>
            </div>
          </dl>
        )}

        {(totals.discountPaise !== 0 || totals.unsplitPaise !== 0) && (
          <ul className="space-y-1 text-sm">
            {totals.discountPaise !== 0 && <li>Discount and round off: {formatPaise(totals.discountPaise)}</li>}
            {totals.unsplitPaise !== 0 && (
              <li>
                Not split: {formatPaise(totals.unsplitPaise)}, from journals that also settle other ledgers. Open them in Tally to see
                who paid what.
              </li>
            )}
          </ul>
        )}

        {totals.unknownFinancePaise !== 0 && (
          <Alert tone="warning" title={`${formatPaise(totals.unknownFinancePaise)} isn't counted`}>
            {list(totals.unknownLedgers.map((l) => `“${l}”`))} looks like a finance company that isn&apos;t in the lender list. Add it as
            another name of the right lender in Settings → Lenders and brands, and it counts as finance.
          </Alert>
        )}

        {recordedAsCash.map((bill) => (
          <Alert key={bill.billNo} tone="warning" title={`Bill ${bill.billNo} is recorded as cash`}>
            Tally shows finance from {list(bill.lenders)} for this customer.{" "}
            {canEdit ? (
              <Link href={`/purchases/${bill.purchaseId}/edit`} className="font-medium underline underline-offset-4">
                Edit the purchase
              </Link>
            ) : (
              "Edit the purchase"
            )}{" "}
            to set it as finance and add the EMI details, so reminders can go out.
          </Alert>
        ))}

        {ledgers.filter((l) => l.shared).map((l) => (
          <p key={`${l.sourceId}-${l.ledger}`} className="text-sm text-muted-foreground [overflow-wrap:anywhere]">
            The Tally ledger “{l.ledger}”{companies.size > 1 ? ` (${l.company})` : ""} is used for other customers&apos; bills too, so its
            payments aren&apos;t shown here. Bill each customer to their own ledger in Tally.
          </p>
        ))}

        {journals.length > 0 && (
          <details className="rounded-md border bg-card p-3">
            <summary className="cursor-pointer text-sm font-medium">Tally journals ({journals.length})</summary>
            <ul className="mt-2 divide-y">
              {journals.map((j) => (
                <li key={j.id} className="space-y-0.5 py-2 text-sm [overflow-wrap:anywhere]">
                  <p className="flex flex-wrap justify-between gap-x-3">
                    <span className="font-medium">
                      {formatPlainDate(j.date)} · Journal {j.voucherNo || "without a number"}
                      {companies.size > 1 && <span className="font-normal text-muted-foreground"> · {j.company}</span>}
                    </span>
                    <span className="tabular-nums">{formatPaise(j.settledPaise)}</span>
                  </p>
                  {j.narration && <p className="text-muted-foreground">{j.narration}</p>}
                  <p className="text-xs text-muted-foreground">
                    {j.split
                      ? <Breakdown items={j.lines.map((line) => `${lineLabel(line)} ${formatPaise(line.amountPaise)}`)} />
                      : "Also settles other ledgers, so it isn't split."}
                  </p>
                </li>
              ))}
            </ul>
          </details>
        )}
      </CardContent>
    </Card>
  );
}
