"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import { useState } from "react";
import { ActionButton, ActionForm, CheckboxField, SelectField, SubmitButton, TextField, TextareaField } from "@/components/form";
import { Button } from "@/components/ui/button";
import { Input, NativeSelect } from "@/components/ui/input";
import { millipaiseToRupeeString, paiseToInput } from "@/lib/money";
import { LANGUAGES } from "@/lib/schemas";
import { VARIABLE_SOURCES } from "@/lib/templates";
import { cn } from "@/lib/utils";
import type { TemplateVariable } from "@/server/db/schema";
import {
  addListEntryAction,
  createUserAction,
  resetPasswordAction,
  saveKeywordsAction,
  saveMessagingSettingsAction,
  saveReminderSettingsAction,
  saveRewardSettingsAction,
  saveSlabsAction,
  saveTemplateAction,
  saveListAliasesAction,
  setListEntryActiveAction,
  setUserActiveAction,
  updateUserAction,
} from "./actions";

const TABS = [
  { href: "/settings", label: "General" },
  { href: "/settings/users", label: "Users" },
  { href: "/settings/templates", label: "Templates" },
  { href: "/settings/lists", label: "Lenders and brands" },
];

export function SettingsTabs() {
  const pathname = usePathname();
  return (
    <div className="-mx-4 mb-5 overflow-x-auto px-4 md:mx-0 md:px-0">
      <nav className="inline-flex gap-1 rounded-lg bg-muted p-1" aria-label="Settings sections">
        {TABS.map((t) => {
          const active = t.href === "/settings" ? pathname === "/settings" : pathname.startsWith(t.href);
          return (
            <Link
              key={t.href}
              href={t.href}
              aria-current={active ? "page" : undefined}
              className={cn("whitespace-nowrap rounded-md px-3 py-1.5 text-sm font-medium", active ? "bg-card shadow-xs" : "text-muted-foreground hover:text-foreground")}
            >
              {t.label}
            </Link>
          );
        })}
      </nav>
    </div>
  );
}

export function RewardSettingsForm({ value }: { value: { validityMonths: number; financePurchasesEarn: boolean; redeemOn: string } }) {
  return (
    <ActionForm action={saveRewardSettingsAction} successToast="Saved.">
      <div className="grid gap-4 md:grid-cols-2">
        <TextField name="validityMonths" label="Voucher valid for (months)" inputMode="numeric" defaultValue={value.validityMonths} />
        <SelectField
          name="redeemOn"
          label="Vouchers can be used on (open question 4)"
          options={[
            { value: "any", label: "Any purchase" },
            { value: "phone", label: "Phone purchases only" },
          ]}
          defaultValue={value.redeemOn}
        />
      </div>
      <CheckboxField name="financePurchasesEarn" label="Finance purchases earn vouchers (open question 3)" defaultChecked={value.financePurchasesEarn} />
      <SubmitButton>Save reward settings</SubmitButton>
    </ActionForm>
  );
}

type SlabRow = { id?: number; minPaise: number | null; maxPaise: number | null; rewardPaise: number | null };

export function SlabsForm({ slabs }: { slabs: SlabRow[] }) {
  const [rows, setRows] = useState<SlabRow[]>(slabs.length ? slabs : [{ minPaise: null, maxPaise: null, rewardPaise: null }]);
  return (
    <ActionForm action={saveSlabsAction} successToast="Slabs saved.">
      <div className="space-y-2">
        <div className="hidden grid-cols-[1fr_1fr_1fr_auto] gap-2 text-xs font-medium text-muted-foreground md:grid">
          <span>Bill amount from (₹)</span>
          <span>to (₹, empty = no limit)</span>
          <span>Voucher (₹)</span>
          <span className="w-16" />
        </div>
        {rows.map((r, i) => (
          <div key={`${r.id ?? "new"}-${i}`} className="grid grid-cols-3 gap-2 md:grid-cols-[1fr_1fr_1fr_auto]">
            {r.id && <input type="hidden" name={`id${i}`} value={r.id} />}
            <Input name={`min${i}`} aria-label={`Slab ${i + 1} from`} inputMode="decimal" defaultValue={paiseToInput(r.minPaise)} placeholder="From" />
            <Input name={`max${i}`} aria-label={`Slab ${i + 1} to`} inputMode="decimal" defaultValue={paiseToInput(r.maxPaise)} placeholder="No limit" />
            <Input name={`reward${i}`} aria-label={`Slab ${i + 1} voucher amount`} inputMode="decimal" defaultValue={paiseToInput(r.rewardPaise)} placeholder="Voucher" />
            <Button type="button" variant="ghost" size="sm" className="col-span-3 justify-self-start md:col-span-1" onClick={() => setRows(rows.filter((_, j) => j !== i))}>
              Remove
            </Button>
          </div>
        ))}
      </div>
      <div className="flex flex-wrap gap-2">
        {rows.length < 20 && (
          <Button type="button" variant="outline" onClick={() => setRows([...rows, { minPaise: null, maxPaise: null, rewardPaise: null }])}>
            Add slab
          </Button>
        )}
        <SubmitButton>Save slabs</SubmitButton>
      </div>
      <p className="text-xs text-muted-foreground">Amounts are compared in whole rupees, both ends included. Removed slabs are switched off, not deleted.</p>
    </ActionForm>
  );
}

export function ReminderSettingsForm({ value }: { value: { daysBefore: number; sendTime: string; secondOnDueDate: boolean } }) {
  return (
    <ActionForm action={saveReminderSettingsAction} successToast="Saved.">
      <div className="grid gap-4 md:grid-cols-2">
        <TextField name="daysBefore" label="Send this many days before the due date" inputMode="numeric" defaultValue={value.daysBefore} />
        <TextField name="sendTime" label="Send time (IST)" type="time" defaultValue={value.sendTime} />
      </div>
      <CheckboxField name="secondOnDueDate" label="Also send a second reminder on the due date" defaultChecked={value.secondOnDueDate} />
      <SubmitButton>Save reminder settings</SubmitButton>
    </ActionForm>
  );
}

export function MessagingSettingsForm({
  value,
}: {
  value: { dailyLimit: number; pricesMillipaise: Record<"utility" | "marketing" | "service" | "authentication", number>; gstBasisPoints: number; monthlyOfferCapPaise: number };
}) {
  return (
    <ActionForm action={saveMessagingSettingsAction} successToast="Saved.">
      <div className="grid gap-4 md:grid-cols-2">
        <TextField
          name="dailyLimit"
          label="Daily messaging limit"
          inputMode="numeric"
          defaultValue={value.dailyLimit}
          hint="New customers you can message in 24 hours: 250 before Meta business verification, 2,000 after."
        />
        <TextField name="monthlyOfferCap" label="Monthly spending cap for offers (₹)" inputMode="decimal" defaultValue={paiseToInput(value.monthlyOfferCapPaise)} hint="Offers that would go over it are blocked. Reminders are never blocked." />
        <TextField name="priceUtility" label="Utility (reminder) price per message (₹)" inputMode="decimal" defaultValue={millipaiseToRupeeString(value.pricesMillipaise.utility)} />
        <TextField name="priceMarketing" label="Marketing (offer) price per message (₹)" inputMode="decimal" defaultValue={millipaiseToRupeeString(value.pricesMillipaise.marketing)} />
        <TextField name="priceService" label="Service price per message (₹)" inputMode="decimal" defaultValue={millipaiseToRupeeString(value.pricesMillipaise.service)} />
        <TextField name="priceAuthentication" label="Authentication price per message (₹)" inputMode="decimal" defaultValue={millipaiseToRupeeString(value.pricesMillipaise.authentication)} />
        <TextField name="gstPercent" label="GST (%)" inputMode="decimal" defaultValue={value.gstBasisPoints / 100} />
      </div>
      <p className="text-xs text-muted-foreground">Prices are before GST, from Meta&apos;s INR rate card. Check them before go-live; Meta changes them.</p>
      <SubmitButton>Save messaging settings</SubmitButton>
    </ActionForm>
  );
}

export function KeywordsForm({ value }: { value: { optOut: string[]; optIn: string[] } }) {
  return (
    <ActionForm action={saveKeywordsAction} successToast="Saved.">
      <div className="grid gap-4 md:grid-cols-2">
        <TextareaField
          name="optOut"
          label="Opt-out keywords (one per line)"
          rows={5}
          defaultValue={value.optOut.join("\n")}
          hint="A reply that is exactly one of these stops all WhatsApp messages at once. Add the Hindi, Bengali and Assamese words agreed with the shop."
        />
        <TextareaField name="optIn" label="Opt-in keywords for offers (one per line)" rows={5} defaultValue={value.optIn.join("\n")} hint="A reply that is exactly one of these records consent to offers." />
      </div>
      <SubmitButton>Save keywords</SubmitButton>
    </ActionForm>
  );
}

export function CreateUserForm() {
  return (
    <ActionForm action={createUserAction} resetOnSuccess>
      <div className="grid gap-4 md:grid-cols-2">
        <TextField name="name" label="Name" required />
        <TextField name="username" label="Username" autoCapitalize="none" autoComplete="off" hint="Lower-case letters, numbers, dots or dashes." required />
        <TextField name="password" label="Password" type="password" autoComplete="new-password" hint="At least 10 characters. Give it to them in person." required />
        <SelectField
          name="role"
          label="Role"
          options={[
            { value: "staff", label: "Staff" },
            { value: "admin", label: "Admin" },
          ]}
          defaultValue="staff"
        />
      </div>
      <SubmitButton>Create account</SubmitButton>
    </ActionForm>
  );
}

export function UserControls({ user, isSelf }: { user: { id: string; name: string; role: string; active: boolean }; isSelf: boolean }) {
  return (
    <details className="rounded-md border bg-card p-3">
      <summary className="cursor-pointer text-sm font-medium">Manage</summary>
      <div className="mt-3 space-y-4">
        <ActionForm action={updateUserAction} successToast="Saved.">
          <input type="hidden" name="userId" value={user.id} />
          <div className="grid gap-3 md:grid-cols-2">
            <TextField name="name" label="Name" defaultValue={user.name} />
            <SelectField
              name="role"
              label="Role"
              options={[
                { value: "staff", label: "Staff" },
                { value: "admin", label: "Admin" },
              ]}
              defaultValue={user.role}
            />
          </div>
          <SubmitButton variant="secondary">Save</SubmitButton>
        </ActionForm>
        <ActionForm action={resetPasswordAction} successToast="Password reset." resetOnSuccess>
          <input type="hidden" name="userId" value={user.id} />
          <TextField name="password" label="New password" type="password" autoComplete="new-password" />
          <SubmitButton variant="outline">Reset password</SubmitButton>
        </ActionForm>
        {!isSelf && (
          <ActionButton
            action={setUserActiveAction}
            hidden={{ userId: user.id, active: user.active ? "0" : "1" }}
            variant={user.active ? "destructive" : "outline"}
            confirm={user.active ? `Deactivate ${user.name}? They are signed out straight away.` : undefined}
          >
            {user.active ? "Deactivate" : "Reactivate"}
          </ActionButton>
        )}
      </div>
    </details>
  );
}

export function AddListEntryForm({ kind, label }: { kind: "lender" | "brand"; label: string }) {
  return (
    <ActionForm action={addListEntryAction} className="flex flex-wrap items-end gap-2 space-y-0" resetOnSuccess successToast="Added.">
      <input type="hidden" name="kind" value={kind} />
      <TextField name="name" label={label} wrapperClassName="min-w-48 flex-1" />
      <SubmitButton variant="secondary">Add</SubmitButton>
    </ActionForm>
  );
}

/** Other names an import recognises: Tally ledger names for lenders, item-name codes for brands. */
export function ListAliasesForm({ kind, id, name, aliases }: { kind: "lender" | "brand"; id: number; name: string; aliases: string[] }) {
  return (
    <details className="mt-0.5">
      <summary className="cursor-pointer text-xs text-muted-foreground hover:text-foreground">
        {aliases.length ? `Also known as ${aliases.join(", ")}` : "Add other names"}
      </summary>
      <ActionForm action={saveListAliasesAction} className="mt-2 flex flex-wrap items-end gap-2 space-y-0" successToast="Other names saved.">
        <input type="hidden" name="kind" value={kind} />
        <input type="hidden" name="id" value={id} />
        <TextField
          name="aliases"
          label={`Other names for ${name}`}
          defaultValue={aliases.join(", ")}
          hint={
            kind === "lender"
              ? "As written in Tally ledgers or lender files, such as TVS FINANCE. Separate names with commas."
              : "As written in item names, such as SM- for Samsung model codes. Separate names with commas."
          }
          wrapperClassName="min-w-48 flex-1"
        />
        <SubmitButton variant="secondary">Save other names</SubmitButton>
      </ActionForm>
    </details>
  );
}

export function ListEntryToggle({ kind, id, active }: { kind: "lender" | "brand"; id: number; active: boolean }) {
  return (
    <ActionButton action={setListEntryActiveAction} hidden={{ kind, id, active: active ? "0" : "1" }} variant="ghost" size="sm">
      {active ? "Hide" : "Show again"}
    </ActionButton>
  );
}

type TemplateDefaults = {
  id: number;
  name: string;
  metaName: string;
  language: string;
  metaLanguageCode: string;
  gupshupTemplateId: string | null;
  category: "utility" | "marketing";
  body: string;
  variables: TemplateVariable[];
  headerType: string;
  buttonText: string | null;
  active: boolean;
};

export function TemplateForm({ template }: { template?: TemplateDefaults }) {
  const [category, setCategory] = useState(template?.category ?? "utility");
  const [body, setBody] = useState(template?.body ?? "");
  const count = new Set([...body.matchAll(/\{\{\s*(\d+)\s*\}\}/g)].map((m) => m[1])).size;
  const sources = Object.entries(VARIABLE_SOURCES).filter(([k]) =>
    category === "utility" ? k !== "text" : ["customer_name", "phone_model", "text"].includes(k),
  );
  return (
    <ActionForm action={saveTemplateAction}>
      {template && <input type="hidden" name="id" value={template.id} />}
      <div className="grid gap-4 md:grid-cols-2">
        <SelectField
          name="category"
          label="Category"
          options={[
            { value: "utility", label: "Utility: EMI reminder" },
            { value: "marketing", label: "Marketing: offer" },
          ]}
          defaultValue={category}
          onChange={(e) => setCategory(e.currentTarget.value as "utility" | "marketing")}
        />
        <SelectField name="language" label="Customer language this version is for" options={Object.entries(LANGUAGES).map(([value, label]) => ({ value, label }))} defaultValue={template?.language ?? "en"} />
        <TextField name="name" label="Template name (shared by all its languages)" defaultValue={template?.name} placeholder="emi_reminder" hint="Offers pick a template by this name." />
        <TextField name="metaName" label="Name in WhatsApp Manager" defaultValue={template?.metaName} placeholder="Same as above unless it differs" hint="E.g. emi_reminder_as for an Assamese version (Meta has no Assamese)." />
        <TextField name="metaLanguageCode" label="Language code in WhatsApp Manager" defaultValue={template?.metaLanguageCode ?? "en"} placeholder="en, en_US, hi, bn" />
        <TextField name="gupshupTemplateId" label="Gupshup template ID" defaultValue={template?.gupshupTemplateId} hint="From the Gupshup console → Templates, for this language. Needed to send through Gupshup." />
        {category === "marketing" && (
          <SelectField
            name="headerType"
            label="Header"
            options={[
              { value: "none", label: "None" },
              { value: "image", label: "Image" },
              { value: "video", label: "Video" },
            ]}
            defaultValue={template?.headerType ?? "none"}
          />
        )}
      </div>
      <TextareaField
        name="body"
        label="Body, copied exactly from WhatsApp Manager"
        rows={5}
        defaultValue={template?.body}
        onChange={(e) => setBody(e.currentTarget.value)}
        hint={category === "utility" ? "Reminder templates must be purely informational: no offers, discounts or promotions." : "Include how to stop offers, e.g. Reply STOP."}
      />
      {count > 0 && (
        <fieldset className="space-y-2 rounded-lg bg-muted/60 p-3">
          <legend className="text-sm font-medium">What fills each placeholder</legend>
          {Array.from({ length: count }, (_, i) => (
            <div key={i} className="grid grid-cols-[3rem_1fr] items-center gap-2 md:grid-cols-[3rem_1fr_1fr]">
              <span className="font-mono text-sm">{`{{${i + 1}}}`}</span>
              <NativeSelect name={`var${i + 1}`} aria-label={`Placeholder ${i + 1}`} defaultValue={template?.variables[i]?.source ?? ""}>
                <option value="">Choose</option>
                {sources.map(([k, label]) => (
                  <option key={k} value={k}>
                    {label}
                  </option>
                ))}
              </NativeSelect>
              <Input name={`label${i + 1}`} aria-label={`Label for placeholder ${i + 1}`} defaultValue={template?.variables[i]?.label ?? ""} placeholder="Label (e.g. Offer text)" className="col-span-2 md:col-span-1" />
            </div>
          ))}
        </fieldset>
      )}
      {category === "marketing" && <TextField name="buttonText" label="Link button text (optional, for the preview)" defaultValue={template?.buttonText} placeholder="Watch video" />}
      <CheckboxField name="active" label="Active (can be used)" defaultChecked={template?.active ?? true} />
      <SubmitButton>Save template</SubmitButton>
    </ActionForm>
  );
}
