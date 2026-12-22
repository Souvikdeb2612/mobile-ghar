"use server";

import { revalidatePath } from "next/cache";
import { redirect, RedirectType } from "next/navigation";
import { handleAction, parseInput, type FormState } from "@/server/action";
import { getDb } from "@/server/db";
import { UserError } from "@/server/errors";
import { triggerDispatch } from "@/server/jobs/boss";
import { actionUser, toActor } from "@/server/session";
import { campaignInputSchema, cancelCampaign, createCampaign } from "@/server/whatsapp/offers";
import { filtersFromParams } from "./offer-params";

export async function createCampaignAction(_prev: FormState, formData: FormData): Promise<FormState> {
  let id = 0;
  const result = await handleAction(async () => {
    const actor = toActor(await actionUser("sendOffers"));
    const params = new URLSearchParams();
    for (const [k, v] of formData.entries()) if (typeof v === "string" && !k.startsWith("$ACTION")) params.append(k, v);
    const text: Record<string, string> = {};
    for (const [k, v] of params.entries()) if (/^t\d+$/.test(k)) text[k.slice(1)] = v;
    const input = parseInput(campaignInputSchema, {
      name: params.get("offerName") ?? "",
      templateName: params.get("template") ?? "",
      filters: filtersFromParams(params),
      text,
      headerMediaUrl: params.get("media") ?? "",
    });
    if (params.get("confirm") !== "on") throw new UserError("Tick the box to confirm the cost before sending.");
    id = await createCampaign(getDb(), actor, input);
    await triggerDispatch();
  });
  if (!result?.ok) return result;
  revalidatePath("/messages/offers");
  redirect(`/messages/offers/${id}?queued=1`, RedirectType.replace);
}

export async function cancelCampaignAction(_prev: FormState, formData: FormData): Promise<FormState> {
  return handleAction(async () => {
    const actor = toActor(await actionUser("sendOffers"));
    const id = Number(formData.get("campaignId"));
    if (!Number.isInteger(id) || id <= 0) throw new UserError("Reload the page and try again.");
    await cancelCampaign(getDb(), actor, id);
    revalidatePath(`/messages/offers/${id}`);
    return { ok: true, message: "Offer cancelled. Messages not yet sent won't go out." };
  });
}
