"use client";

import { ActionForm, CheckboxField, SubmitButton, TextField } from "@/components/form";
import { createCampaignAction } from "../../actions";

export function SendOfferForm({ hidden, recipients, costLabel }: { hidden: Array<[string, string]>; recipients: number; costLabel: string }) {
  return (
    <ActionForm action={createCampaignAction}>
      {hidden.map(([k, v], i) => (
        <input key={`${k}-${i}`} type="hidden" name={k} value={v} />
      ))}
      <TextField name="offerName" label="Name this offer" placeholder="e.g. Diwali Samsung upgrade" hint="For your records only. Customers don't see it." required />
      <CheckboxField name="confirm" label={`I checked the preview. Send to ${recipients.toLocaleString("en-IN")} customers for about ${costLabel}.`} />
      <SubmitButton size="lg" pendingText="Queuing…">
        Send offer to {recipients.toLocaleString("en-IN")} customers
      </SubmitButton>
    </ActionForm>
  );
}
