"use client";

import { useState, useTransition } from "react";
import { ActionForm, SubmitButton, TextField } from "@/components/form";
import { Button } from "@/components/ui/button";
import { Input, Label } from "@/components/ui/input";
import { formatPlainDate } from "@/lib/dates";
import { manageConnection, savePurchaseStartAction, saveSalesStartAction } from "./actions";

export function ConnectionForm({ id, today, active }: { id?: number; today?: string; active?: boolean }) {
  const [pending, start] = useTransition();
  const [key, setKey] = useState<string | null>(null);
  const [copied, setCopied] = useState(false);
  const [error, setError] = useState<string | null>();
  return (
    <form className="space-y-3" action={(data) => {
      if (active && !window.confirm("This immediately stops the current connector for this company. Continue?")) return;
      start(async () => {
        setKey(null);
        setCopied(false);
        setError(null);
        const result = await manageConnection(data);
        setKey(result.token);
        setError(result.error);
      });
    }}>
      {id ? (
        <div className="flex flex-wrap gap-2">
          <input type="hidden" name="id" value={id} />
          <Button disabled={pending} variant="outline" size="sm" name="operation" value="replace">Replace key</Button>
          {active && <Button disabled={pending} variant="ghost" size="sm" name="operation" value="revoke">Disconnect</Button>}
        </div>
      ) : (
        <div className="flex flex-wrap items-end gap-3">
          <Label className="flex-1 basis-56 space-y-2">Exact company name in Tally<Input name="company" required maxLength={200} /></Label>
          <Label className="space-y-2">Sync from<Input name="start" type="date" required min="2000-01-01" max={today} defaultValue={today} /></Label>
          <Button disabled={pending} name="operation" value="pair">Create key</Button>
        </div>
      )}
      {error && <p role="alert" className="text-sm text-destructive">{error}</p>}
      {key && (
        <div className="space-y-2 rounded-lg bg-muted p-3 text-sm" role="status">
          <p>Paste this key into Mobile Ghar Sync on the billing PC. It disappears when you leave this page.</p>
          <code className="block select-all break-all">{key}</code>
          <Button type="button" size="sm" onClick={async () => {
            try { await navigator.clipboard.writeText(key); setCopied(true); }
            catch { setError("Select the key and copy it manually."); }
          }}>{copied ? "Copied" : "Copy key"}</Button>
          <Button type="button" variant="ghost" size="sm" onClick={() => setKey(null)}>Hide key</Button>
        </div>
      )}
    </form>
  );
}

export function SalesStartForm({ id, start, today, hours }: { id: number; start: string; today: string; hours: number }) {
  return (
    <ActionForm action={saveSalesStartAction} successToast="Start date saved." onSubmit={(event) => {
      const date = String(new FormData(event.currentTarget).get("salesStart") ?? "");
      if (date && date < start && !window.confirm(`Bring in sales from ${formatPlainDate(date)}? Their customers can be archived later, but not deleted.`)) event.preventDefault();
    }}>
      <input type="hidden" name="id" value={id} />
      <TextField name="salesStart" label="Read sales from" type="date" required min="2000-01-01" max={today} defaultValue={start}
        hint={`An earlier date brings in older bills and their payments. The billing PC reads one older day every five minutes, so allow about ${hours} ${hours === 1 ? "hour" : "hours"} with it on. A later date stops reading older bills and keeps the ones already here.`} />
      <SubmitButton variant="outline">Save sales date</SubmitButton>
    </ActionForm>
  );
}

export function PurchaseStartForm({ id, start, latest }: { id: number; start: string; latest: string }) {
  return (
    <ActionForm action={savePurchaseStartAction} successToast="Start date saved.">
      <input type="hidden" name="id" value={id} />
      <TextField name="purchaseStart" label="Read supplier purchases from" type="date" required min="2000-01-01" max={latest}
        defaultValue={start} hint="Go back far enough to cover phones still in stock, so their sales show a profit. The billing PC reads one older day every five minutes." />
      <SubmitButton variant="outline">Save start date</SubmitButton>
    </ActionForm>
  );
}
