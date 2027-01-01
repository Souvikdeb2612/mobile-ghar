"use server";

import { revalidatePath } from "next/cache";
import { redirect, RedirectType } from "next/navigation";
import { customerSchema, purchaseSchema } from "@/lib/schemas";
import { formObject, handleAction, parseInput, type FormState } from "@/server/action";
import { getDb } from "@/server/db";
import { UserError } from "@/server/errors";
import { createCustomer, setCustomerArchived, updateCustomer } from "@/server/services/customers";
import { createPurchase, setPurchaseArchived, updatePurchase, getPurchaseWithPlan } from "@/server/services/purchases";
import { actionUser, toActor } from "@/server/session";

function idFrom(formData: FormData, key = "id"): number {
  const id = Number(formData.get(key));
  if (!Number.isInteger(id) || id <= 0) throw new UserError("Something is missing from the form. Reload the page and try again.");
  return id;
}

/** New customer, optionally with their first purchase, in one go. */
export async function createCustomerAction(_prev: FormState, formData: FormData): Promise<FormState> {
  let id = 0;
  const result = await handleAction(async () => {
    const actor = toActor(await actionUser("editRecords"));
    const values = formObject(formData);
    const customer = parseInput(customerSchema, values);
    const withPurchase = values.addPurchase === "on";
    const purchase = withPurchase ? parseInput(purchaseSchema, values) : null;
    const db = getDb();
    id = await db.transaction(async (tx) => {
      const customerId = await createCustomer(tx, actor, customer);
      if (purchase) await createPurchase(tx, actor, customerId, purchase);
      return customerId;
    });
  }, formData);
  if (!result?.ok) return result;
  revalidatePath("/customers");
  redirect(`/customers/${id}?saved=1`, RedirectType.replace);
}

export async function updateCustomerAction(_prev: FormState, formData: FormData): Promise<FormState> {
  let id = 0;
  const result = await handleAction(async () => {
    const actor = toActor(await actionUser("editRecords"));
    id = idFrom(formData);
    await updateCustomer(getDb(), actor, id, parseInput(customerSchema, formObject(formData)));
  }, formData);
  if (!result?.ok) return result;
  revalidatePath(`/customers/${id}`);
  redirect(`/customers/${id}?saved=1`, RedirectType.replace);
}

export async function archiveCustomerAction(_prev: FormState, formData: FormData): Promise<FormState> {
  return handleAction(async () => {
    const actor = toActor(await actionUser("archive"));
    const id = idFrom(formData);
    const archive = formData.get("archive") === "1";
    await setCustomerArchived(getDb(), actor, id, archive);
    revalidatePath(`/customers/${id}`);
    return { ok: true, message: archive ? "Customer archived." : "Customer restored." };
  });
}

export async function createPurchaseAction(_prev: FormState, formData: FormData): Promise<FormState> {
  let customerId = 0;
  let purchaseId = 0;
  const result = await handleAction(async () => {
    const actor = toActor(await actionUser("editRecords"));
    customerId = idFrom(formData, "customerId");
    purchaseId = await createPurchase(getDb(), actor, customerId, parseInput(purchaseSchema, formObject(formData)), String(formData.get("billingOffers") ?? ""));
  }, formData);
  if (!result?.ok) return result;
  revalidatePath(`/customers/${customerId}`);
  // Added while redeeming a voucher: go back to the voucher, which now lists the new bill.
  const redeemCard = String(formData.get("redeemCard") ?? "").trim();
  const redeemPrice = String(formData.get("redeemPrice") ?? "").trim();
  if (redeemCard) redirect(`/rewards/redeem?${new URLSearchParams({ card: redeemCard, ...(redeemPrice ? { price: redeemPrice } : {}) })}`, RedirectType.replace);
  redirect(`/customers/${customerId}?saved=1#purchase-${purchaseId}`, RedirectType.replace);
}

export async function updatePurchaseAction(_prev: FormState, formData: FormData): Promise<FormState> {
  let customerId = 0;
  let purchaseId = 0;
  const result = await handleAction(async () => {
    const actor = toActor(await actionUser("editRecords"));
    purchaseId = idFrom(formData);
    const db = getDb();
    await updatePurchase(db, actor, purchaseId, parseInput(purchaseSchema, formObject(formData)));
    customerId = (await getPurchaseWithPlan(db, purchaseId))!.purchase.customerId;
  }, formData);
  if (!result?.ok) return result;
  revalidatePath(`/customers/${customerId}`);
  redirect(`/customers/${customerId}?saved=1#purchase-${purchaseId}`, RedirectType.replace);
}

export async function archivePurchaseAction(_prev: FormState, formData: FormData): Promise<FormState> {
  return handleAction(async () => {
    const actor = toActor(await actionUser("archive"));
    const id = idFrom(formData);
    const archive = formData.get("archive") === "1";
    await setPurchaseArchived(getDb(), actor, id, archive);
    revalidatePath("/customers/[id]", "page");
    return { ok: true, message: archive ? "Purchase archived." : "Purchase restored." };
  });
}
