"use client";

import { ActionForm, SubmitButton, TextField } from "@/components/form";
import { paiseToInput } from "@/lib/money";
import { closePlanAction, updatePaidAction } from "./actions";

/** "Update paid amount": type the new total, or record one more EMI. */
export function UpdatePaidForm({
  planId,
  paidPaise,
  emiPaise,
  advanceEmis = 0,
  compact,
}: {
  planId: number;
  paidPaise: number;
  emiPaise: number;
  advanceEmis?: number;
  compact?: boolean;
}) {
  return (
    <div className="space-y-2">
      <ActionForm action={updatePaidAction} successToast="Paid amount saved." className={compact ? "space-y-2" : undefined}>
        <input type="hidden" name="planId" value={planId} />
        <div className="flex flex-wrap items-end gap-2">
          <TextField
            name="paidAmount"
            label="Total paid so far (₹)"
            inputMode="decimal"
            defaultValue={paiseToInput(paidPaise)}
            hint={advanceEmis ? `Includes the ${advanceEmis === 1 ? "EMI" : `${advanceEmis} EMIs`} paid in advance.` : undefined}
            wrapperClassName="min-w-40 flex-1"
          />
          <SubmitButton variant="secondary">Save</SubmitButton>
        </div>
      </ActionForm>
      <ActionForm action={updatePaidAction} successToast="One more EMI recorded." className="space-y-0">
        <input type="hidden" name="planId" value={planId} />
        <input type="hidden" name="addOne" value="1" />
        <SubmitButton variant="link" size="sm" pendingText="Saving…">
          + Record one EMI of ₹{paiseToInput(emiPaise)} paid
        </SubmitButton>
      </ActionForm>
    </div>
  );
}

export function ClosePlanForm({ planId }: { planId: number }) {
  return (
    <ActionForm action={closePlanAction} successToast="Plan closed.">
      <input type="hidden" name="planId" value={planId} />
      <TextField name="reason" label="Reason for closing" placeholder="e.g. Loan foreclosed, phone returned" />
      <SubmitButton variant="outline">Close plan</SubmitButton>
    </ActionForm>
  );
}
