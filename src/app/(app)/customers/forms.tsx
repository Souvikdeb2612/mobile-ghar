"use client";

import { useState } from "react";
import { BackLink } from "@/components/back-link";
import { ActionForm, CheckboxField, SelectField, SubmitButton, TextField, TextareaField, useFormState } from "@/components/form";
import { buttonVariants } from "@/components/ui/button";
import { customerLabel } from "@/lib/customer-name";
import { formatImei } from "@/lib/imei";
import { paiseToInput } from "@/lib/money";
import { formatMobile } from "@/lib/phone";
import { LANGUAGES } from "@/lib/schemas";
import { createCustomerAction, createPurchaseAction, updateCustomerAction, updatePurchaseAction } from "./actions";

type Option = { id: number; name: string };

export type CustomerDefaults = {
  id: number;
  name: string | null;
  mobile: string;
  altMobile: string | null;
  address: string | null;
  dob: string | null;
  language: string;
  notes: string | null;
  remindersOptIn: boolean;
  remindersOptInSource: string | null;
  offersOptIn: boolean;
  offersOptInSource: string | null;
  optedOutAt: Date | null;
  optOutReason: string | null;
};

export type PurchaseDefaults = {
  id: number;
  billNo: string;
  purchaseDate: string;
  brandId: number | null;
  model: string | null;
  variant: string | null;
  colour: string | null;
  isPhone: boolean;
  imei1: string | null;
  imei2: string | null;
  amountPaise: number;
  paymentType: "cash" | "finance";
  lenderId: number | null;
};

export type PlanDefaults = {
  agreementNo: string | null;
  downPaymentPaise: number | null;
  emiAmountPaise: number;
  tenureMonths: number;
  advanceEmis: number;
  firstDueDate: string;
  paidAmountPaise: number;
} | null;

const languageOptions = Object.entries(LANGUAGES).map(([value, label]) => ({ value, label }));
const consentSources = ["Signed at counter", "Replied YES on WhatsApp", "Form", "Told staff in person"];
/** The usual ways to agree, plus the one already on record if it is different. */
const sourceOptions = (current: string | null | undefined) =>
  [...new Set([...consentSources, ...(current ? [current] : [])])].map((s) => ({ value: s, label: s }));

function Section({ title, children, description }: { title: string; description?: string; children: React.ReactNode }) {
  return (
    <fieldset className="panel min-w-0 space-y-4 p-4 md:p-5">
      <legend className="sr-only">{title}</legend>
      <div>
        <h2 className="text-lg font-semibold tracking-tight">{title}</h2>
        {description && <p className="text-sm text-muted-foreground">{description}</p>}
      </div>
      {children}
    </fieldset>
  );
}

export function CustomerFields({ customer, mobile, isAdmin }: { customer?: CustomerDefaults; mobile?: string; isAdmin: boolean }) {
  const state = useFormState();
  const submitted = state?.values;
  const [remindersOn, setRemindersOn] = useState(submitted ? submitted.remindersOptIn === "on" : Boolean(customer?.remindersOptIn));
  const [optIn, setOptIn] = useState(submitted ? submitted.offersOptIn === "on" : Boolean(customer?.offersOptIn));
  const [optOut, setOptOut] = useState(submitted ? submitted.optOut === "on" : Boolean(customer?.optedOutAt));
  const hadOptOut = Boolean(customer?.optedOutAt);
  return (
    <Section title="Customer">
      {customer && (
        <>
          <input type="hidden" name="baselineOptOut" value={customer.optedOutAt ? "1" : "0"} />
          <input type="hidden" name="baselineRemindersOptIn" value={customer.remindersOptIn ? "1" : "0"} />
          <input type="hidden" name="baselineOffersOptIn" value={customer.offersOptIn ? "1" : "0"} />
        </>
      )}
      <div className="grid gap-4 md:grid-cols-2">
        <TextField name="name" label="Name" defaultValue={customer?.name} autoComplete="off" required />
        <TextField
          name="mobile"
          label="Mobile"
          type="tel"
          inputMode="tel"
          defaultValue={customer ? formatMobile(customer.mobile) : mobile ? formatMobile(mobile) : ""}
          hint="10 digits. This is the customer's key."
          required
        />
        <TextField name="altMobile" label="Alternate mobile (optional)" type="tel" inputMode="tel" defaultValue={customer?.altMobile ? formatMobile(customer.altMobile) : ""} />
        <SelectField name="language" label="Message language" options={languageOptions} defaultValue={customer?.language ?? "en"} hint="WhatsApp messages use this language when a template exists in it." />
        <TextField name="dob" label="Date of birth (optional)" type="date" defaultValue={customer?.dob} />
      </div>
      <TextareaField name="address" label="Address (optional)" rows={2} defaultValue={customer?.address} />
      <TextareaField name="notes" label="Notes (optional)" rows={2} defaultValue={customer?.notes} />

      <div className="space-y-3 rounded-lg bg-muted/60 p-3">
        <CheckboxField
          name="remindersOptIn"
          label="Customer agreed to get EMI reminders on WhatsApp"
          hint="Reminders only go to customers who agreed. Ask at every finance sale."
          defaultChecked={customer?.remindersOptIn}
          onChange={(e) => setRemindersOn(e.currentTarget.checked)}
        />
        {remindersOn && (
          <SelectField
            name="remindersOptInSource"
            label="How they agreed to reminders"
            options={sourceOptions(customer?.remindersOptInSource)}
            defaultValue={customer?.remindersOptInSource ?? consentSources[0]}
          />
        )}
        <CheckboxField
          name="offersOptIn"
          label="Customer agreed to receive Mobile Ghar offers and festive greetings on WhatsApp"
          hint="Only customers who agreed get offer messages."
          defaultChecked={customer?.offersOptIn}
          onChange={(e) => setOptIn(e.currentTarget.checked)}
        />
        {optIn && (
          <SelectField
            name="offersOptInSource"
            label="How they agreed to offers"
            options={sourceOptions(customer?.offersOptInSource)}
            defaultValue={customer?.offersOptInSource ?? consentSources[0]}
          />
        )}
        <CheckboxField
          name="optOut"
          label="Customer asked to stop all WhatsApp messages"
          hint={hadOptOut && !isAdmin ? "Only the admin can clear an opt-out." : "Stops reminders and offers straight away."}
          defaultChecked={Boolean(customer?.optedOutAt)}
          disabled={hadOptOut && !isAdmin}
          onChange={(e) => setOptOut(e.currentTarget.checked)}
        />
        {hadOptOut && !isAdmin && <input type="hidden" name="optOut" value="on" />}
        {optOut && <TextField name="optOutReason" label="Reason (optional)" defaultValue={customer?.optOutReason} placeholder="Asked at the counter" />}
      </div>
    </Section>
  );
}

export function PurchaseFields({
  purchase,
  plan,
  brands,
  lenders,
  today,
  title = "Purchase",
}: {
  purchase?: PurchaseDefaults;
  plan?: PlanDefaults;
  brands: Option[];
  lenders: Option[];
  today: string;
  title?: string;
}) {
  const state = useFormState();
  const submitted = state?.values;
  const [paymentType, setPaymentType] = useState(submitted?.paymentType ?? purchase?.paymentType ?? "cash");
  const [isPhone, setIsPhone] = useState(submitted ? submitted.isPhone === "on" : (purchase?.isPhone ?? true));
  return (
    <Section title={title} description="Copy the bill number, date and amount from the Tally bill.">
      <div className="grid gap-4 md:grid-cols-2">
        <TextField name="billNo" label="Bill number" defaultValue={purchase?.billNo} autoCapitalize="characters" required />
        <TextField name="purchaseDate" label="Purchase date" type="date" defaultValue={purchase?.purchaseDate ?? today} max={today} required />
        <TextField name="amount" label="Amount (₹, after discount)" inputMode="decimal" defaultValue={paiseToInput(purchase?.amountPaise)} placeholder="15999" required />
        <SelectField
          name="paymentType"
          label="Payment"
          options={[
            { value: "cash", label: "Cash (or UPI/card)" },
            { value: "finance", label: "Finance (EMI)" },
          ]}
          defaultValue={purchase?.paymentType ?? "cash"}
          onChange={(e) => setPaymentType(e.currentTarget.value as "cash" | "finance")}
        />
      </div>

      <CheckboxField
        name="isPhone"
        label="This is a phone"
        hint="Phones need IMEI 1. Untick for accessories and other items."
        defaultChecked={purchase?.isPhone ?? true}
        onChange={(e) => setIsPhone(e.currentTarget.checked)}
      />

      <div className="grid gap-4 md:grid-cols-2">
        <SelectField name="brandId" label="Brand" placeholder="Choose a brand" options={brands.map((b) => ({ value: b.id, label: b.name }))} defaultValue={purchase?.brandId} />
        <TextField name="model" label="Model" defaultValue={purchase?.model} placeholder="Galaxy A35" />
        <TextField name="variant" label="Variant (RAM/storage)" defaultValue={purchase?.variant} placeholder="8/128" />
        <TextField name="colour" label="Colour" defaultValue={purchase?.colour} />
        <TextField
          name="imei1"
          label={isPhone ? "IMEI 1" : "IMEI 1 (if any)"}
          inputMode="numeric"
          autoComplete="off"
          defaultValue={purchase?.imei1 ? formatImei(purchase.imei1) : ""}
          hint="15 digits. Dial *#06# on the phone or read the box."
          required={isPhone}
        />
        <TextField name="imei2" label="IMEI 2 (dual SIM, optional)" inputMode="numeric" autoComplete="off" defaultValue={purchase?.imei2 ? formatImei(purchase.imei2) : ""} />
      </div>

      {paymentType === "finance" && (
        <div className="space-y-4 rounded-lg border border-primary/20 bg-accent/40 p-3">
          <div>
            <h3 className="font-medium">EMI plan</h3>
            <p className="text-xs text-muted-foreground">The finance company collects the EMIs. These details drive the reminders.</p>
          </div>
          <div className="grid gap-4 md:grid-cols-2">
            <SelectField name="lenderId" label="Finance company" placeholder="Choose" options={lenders.map((l) => ({ value: l.id, label: l.name }))} defaultValue={purchase?.lenderId} required />
            <TextField name="agreementNo" label="Agreement or loan number (optional)" defaultValue={plan?.agreementNo} />
            <TextField name="emiAmount" label="EMI amount (₹)" inputMode="decimal" defaultValue={paiseToInput(plan?.emiAmountPaise)} required />
            <TextField name="tenureMonths" label="Number of EMIs" inputMode="numeric" defaultValue={plan?.tenureMonths} placeholder="6" hint="All of them, including any paid in advance." required />
            <TextField
              name="advanceEmis"
              label="EMIs paid in advance (optional)"
              inputMode="numeric"
              defaultValue={plan?.advanceEmis ? plan.advanceEmis : ""}
              placeholder="0"
              hint="Paid at the counter. No reminders are sent for them."
            />
            <TextField name="firstDueDate" label="First EMI date" type="date" defaultValue={plan?.firstDueDate} hint="The first EMI due after the sale, after any paid in advance." required />
            <TextField name="downPayment" label="Down payment (₹, optional)" inputMode="decimal" defaultValue={paiseToInput(plan?.downPaymentPaise)} />
            {plan ? (
              <p className="self-end text-sm text-muted-foreground">
                Amount paid so far: <strong className="text-foreground">₹{paiseToInput(plan.paidAmountPaise)}</strong>. Change it with “Update paid amount” on the customer page.
              </p>
            ) : (
              <TextField name="paidAmount" label="Amount paid so far (₹, optional)" inputMode="decimal" hint="Leave empty for a new sale. EMIs paid in advance count as paid." />
            )}
          </div>
        </div>
      )}
    </Section>
  );
}

export function NewCustomerForm({ mobile, brands, lenders, isAdmin, today }: { mobile: string; brands: Option[]; lenders: Option[]; isAdmin: boolean; today: string }) {
  return (
    <ActionForm action={createCustomerAction}>
      <NewCustomerBody mobile={mobile} brands={brands} lenders={lenders} isAdmin={isAdmin} today={today} />
    </ActionForm>
  );
}

function NewCustomerBody({ mobile, brands, lenders, isAdmin, today }: { mobile: string; brands: Option[]; lenders: Option[]; isAdmin: boolean; today: string }) {
  const state = useFormState();
  const [addPurchase, setAddPurchase] = useState(state?.values ? state.values.addPurchase === "on" : true);
  return (
    <>
      <CustomerFields mobile={mobile} isAdmin={isAdmin} />
      <div className="panel p-4 md:p-5">
        <CheckboxField name="addPurchase" label="Add their purchase now" defaultChecked onChange={(e) => setAddPurchase(e.currentTarget.checked)} />
      </div>
      {addPurchase && <PurchaseFields brands={brands} lenders={lenders} today={today} />}
      <div className="flex flex-wrap gap-2">
        <SubmitButton size="lg">Save customer</SubmitButton>
        <BackLink href="/customers" label="Customers" className={buttonVariants({ variant: "ghost", size: "lg" })}>
          Cancel
        </BackLink>
      </div>
    </>
  );
}

export function EditCustomerForm({ customer, isAdmin }: { customer: CustomerDefaults; isAdmin: boolean }) {
  return (
    <ActionForm action={updateCustomerAction}>
      <input type="hidden" name="id" value={customer.id} />
      <CustomerFields customer={customer} isAdmin={isAdmin} />
      <div className="flex flex-wrap gap-2">
        <SubmitButton size="lg">Save changes</SubmitButton>
        <BackLink href={`/customers/${customer.id}`} label={customerLabel(customer.name)} className={buttonVariants({ variant: "ghost", size: "lg" })}>
          Cancel
        </BackLink>
      </div>
    </ActionForm>
  );
}

export function PurchaseForm({
  billingMobile,
  customerId,
  purchase,
  plan,
  brands,
  lenders,
  today,
  redeemCard,
  redeemPrice,
}: {
  billingMobile?: string;
  customerId: number;
  purchase?: PurchaseDefaults;
  plan?: PlanDefaults;
  brands: Option[];
  lenders: Option[];
  today: string;
  /** When the purchase is added while redeeming a voucher, the card to go back to. */
  redeemCard?: string;
  /** The new phone's price already typed there. */
  redeemPrice?: string;
}) {
  return (
    <ActionForm action={purchase ? updatePurchaseAction : createPurchaseAction}>
      {!purchase && billingMobile && <label className="block p-3 border rounded-lg"><input type="checkbox" name="billingOffers" value={billingMobile} /> Customer agreed to receive Mobile Ghar offers and festive greetings on WhatsApp (optional, separate from EMI)</label>}
      <input type="hidden" name="customerId" value={customerId} />
      {redeemCard && <input type="hidden" name="redeemCard" value={redeemCard} />}
      {redeemPrice && <input type="hidden" name="redeemPrice" value={redeemPrice} />}
      {purchase && <input type="hidden" name="id" value={purchase.id} />}
      <PurchaseFields purchase={purchase} plan={plan} brands={brands} lenders={lenders} today={today} />
      <div className="flex flex-wrap gap-2">
        <SubmitButton size="lg">{purchase ? "Save purchase" : "Add purchase"}</SubmitButton>
        <BackLink href={`/customers/${customerId}${purchase ? `#purchase-${purchase.id}` : ""}`} label="Customer" className={buttonVariants({ variant: "ghost", size: "lg" })}>
          Cancel
        </BackLink>
      </div>
    </ActionForm>
  );
}
