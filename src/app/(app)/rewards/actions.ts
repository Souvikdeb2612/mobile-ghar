"use server";

import { revalidatePath } from "next/cache";
import { redirect, RedirectType } from "next/navigation";
import { handleAction, type FormState } from "@/server/action";
import { parseRupeesToPaise } from "@/lib/money";
import { getDb } from "@/server/db";
import { UserError } from "@/server/errors";
import { cancelVoucher, issueVoucher, redeemVoucher } from "@/server/services/vouchers";
import { actionUser, toActor } from "@/server/session";

const positiveId = (v: FormDataEntryValue | null, message: string) => {
  const n = Number(v);
  if (!Number.isInteger(n) || n <= 0) throw new UserError(message);
  return n;
};

export async function issueVoucherAction(_prev: FormState, formData: FormData): Promise<FormState> {
  let id = 0;
  const result = await handleAction(async () => {
    const actor = toActor(await actionUser("issueRedeemVouchers"));
    id = await issueVoucher(getDb(), actor, {
      purchaseId: positiveId(formData.get("purchaseId"), "Choose the purchase that earned the voucher."),
      cardNo: String(formData.get("cardNo") ?? ""),
    });
  }, formData);
  if (!result?.ok) return result;
  revalidatePath("/rewards");
  redirect(`/rewards/${id}?done=issued`, RedirectType.replace);
}

export async function redeemVoucherAction(_prev: FormState, formData: FormData): Promise<FormState> {
  let id = 0;
  const result = await handleAction(async () => {
    const actor = toActor(await actionUser("issueRedeemVouchers"));
    id = await redeemVoucher(getDb(), actor, {
      cardNo: String(formData.get("cardNo") ?? ""),
      purchaseId: positiveId(formData.get("purchaseId"), "Choose the bill the voucher is being used on."),
      pricePaise: parseRupeesToPaise(formData.get("price")),
    });
  }, formData);
  if (!result?.ok) return result;
  revalidatePath("/rewards");
  redirect(`/rewards/${id}?done=redeemed`, RedirectType.replace);
}

export async function cancelVoucherAction(_prev: FormState, formData: FormData): Promise<FormState> {
  return handleAction(async () => {
    const actor = toActor(await actionUser("cancelVouchers"));
    const id = positiveId(formData.get("voucherId"), "Reload the page and try again.");
    await cancelVoucher(getDb(), actor, id, String(formData.get("reason") ?? ""));
    revalidatePath(`/rewards/${id}`);
    revalidatePath("/rewards");
    return { ok: true, message: "Voucher cancelled. Its card number can be used again." };
  }, formData);
}
