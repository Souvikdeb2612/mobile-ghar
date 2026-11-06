"use client";

import { ActionForm, SubmitButton, TextField } from "@/components/form";
import { cancelVoucherAction, issueVoucherAction, redeemVoucherAction } from "./actions";

export function IssueVoucherForm({ purchaseId, amountLabel }: { purchaseId: number; amountLabel: string }) {
  return (
    <ActionForm action={issueVoucherAction}>
      <input type="hidden" name="purchaseId" value={purchaseId} />
      <TextField
        name="cardNo"
        label="Card number"
        hint="Type the number printed on the voucher card you are giving the customer."
        autoCapitalize="characters"
        autoComplete="off"
        autoFocus
        required
      />
      <SubmitButton size="lg">Issue {amountLabel} voucher</SubmitButton>
    </ActionForm>
  );
}

export function RedeemVoucherForm({
  cardNo,
  purchases,
}: {
  cardNo: string;
  purchases: Array<{ id: number; label: string; problem: string | null }>;
}) {
  return (
    <ActionForm action={redeemVoucherAction}>
      <input type="hidden" name="cardNo" value={cardNo} />
      <fieldset className="space-y-2">
        <legend className="mb-2 text-sm font-medium">Bill the voucher is used on</legend>
        {purchases.map((p, i) => (
          <label
            key={p.id}
            className="flex cursor-pointer items-start gap-3 rounded-lg border bg-card p-3 text-sm has-[:checked]:border-primary has-[:checked]:bg-accent/40 has-[:disabled]:cursor-not-allowed has-[:disabled]:opacity-60"
          >
            <input type="radio" name="purchaseId" value={p.id} defaultChecked={i === 0 && !p.problem} disabled={Boolean(p.problem)} className="mt-0.5 size-4 accent-[var(--primary)]" />
            <span>
              {p.label}
              {p.problem && <span className="block text-xs text-destructive">{p.problem}</span>}
            </span>
          </label>
        ))}
      </fieldset>
      <SubmitButton size="lg" pendingText="Redeeming…">
        Redeem voucher
      </SubmitButton>
    </ActionForm>
  );
}

export function CancelVoucherForm({ voucherId }: { voucherId: number }) {
  return (
    <ActionForm action={cancelVoucherAction} successToast="Voucher cancelled.">
      <input type="hidden" name="voucherId" value={voucherId} />
      <TextField name="reason" label="Reason for cancelling" placeholder="e.g. Card number typed wrongly, purchase returned" required />
      <SubmitButton variant="destructive">Cancel voucher</SubmitButton>
    </ActionForm>
  );
}
