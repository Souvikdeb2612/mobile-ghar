"use server";

import { revalidatePath } from "next/cache";
import { redirect, RedirectType } from "next/navigation";
import { parseRupeePriceToMillipaise, parseRupeesToPaise } from "@/lib/money";
import { handleAction, parseInput, type FormState } from "@/server/action";
import { getDb } from "@/server/db";
import { UserError } from "@/server/errors";
import { addEntry, setEntryActive, setEntryAliases, type ListKind } from "@/server/services/reference";
import { saveSlabs } from "@/server/services/rewards";
import { createTemplate, templateInputSchema, updateTemplate } from "@/server/services/templates";
import { createUser, resetPassword, setUserActive, updateUser } from "@/server/services/users";
import { SETTING_SCHEMAS, updateSetting } from "@/server/settings";
import { actionUser, toActor } from "@/server/session";


const text = (f: FormData, k: string) => String(f.get(k) ?? "").trim();
const int = (f: FormData, k: string, label: string) => {
  const v = text(f, k);
  if (!/^\d+$/.test(v)) throw new UserError(`Enter a whole number for ${label}.`, k);
  return Number(v);
};
const rupees = (f: FormData, k: string, label: string) => {
  const p = parseRupeesToPaise(text(f, k));
  if (p === null) throw new UserError(`Enter ${label} in rupees.`, k);
  return p;
};
const price = (f: FormData, k: string, label: string) => {
  const p = parseRupeePriceToMillipaise(text(f, k));
  if (p === null) throw new UserError(`Enter the ${label} price in rupees, e.g. 0.8631.`, k);
  return p;
};

async function admin() {
  return toActor(await actionUser("manageSettings"));
}

function done(message: string): FormState {
  revalidatePath("/settings", "layout");
  return { ok: true, message };
}

export async function saveRewardSettingsAction(_prev: FormState, f: FormData): Promise<FormState> {
  return handleAction(async () => {
    const actor = await admin();
    const value = parseInput(SETTING_SCHEMAS.rewards, {
      validityMonths: int(f, "validityMonths", "validity"),
      financePurchasesEarn: f.get("financePurchasesEarn") === "on",
      redeemOn: text(f, "redeemOn"),
    });
    await updateSetting(getDb(), actor, "rewards", value);
    return done("Reward settings saved.");
  }, f);
}

export async function saveSlabsAction(_prev: FormState, f: FormData): Promise<FormState> {
  return handleAction(async () => {
    const actor = await admin();
    const rows = [];
    for (let i = 0; i < 20; i++) {
      const min = text(f, `min${i}`);
      const reward = text(f, `reward${i}`);
      if (!min && !reward) continue;
      const minPaise = rupees(f, `min${i}`, "the 'from' amount");
      const max = text(f, `max${i}`);
      const maxPaise = max ? rupees(f, `max${i}`, "the 'to' amount") : null;
      const rewardPaise = rupees(f, `reward${i}`, "the voucher amount");
      const id = text(f, `id${i}`);
      rows.push({ id: /^\d+$/.test(id) ? Number(id) : undefined, minPaise, maxPaise, rewardPaise });
    }
    if (rows.length === 0) throw new UserError("Keep at least one slab.");
    await saveSlabs(getDb(), actor, rows);
    return done("Reward slabs saved.");
  }, f);
}

export async function saveReminderSettingsAction(_prev: FormState, f: FormData): Promise<FormState> {
  return handleAction(async () => {
    const actor = await admin();
    const value = parseInput(SETTING_SCHEMAS.reminders, {
      daysBefore: int(f, "daysBefore", "days before"),
      sendTime: text(f, "sendTime"),
      secondOnDueDate: f.get("secondOnDueDate") === "on",
    });
    await updateSetting(getDb(), actor, "reminders", value);
    return done("Reminder settings saved.");
  }, f);
}

export async function saveMessagingSettingsAction(_prev: FormState, f: FormData): Promise<FormState> {
  return handleAction(async () => {
    const actor = await admin();
    const gst = Number(text(f, "gstPercent"));
    if (!Number.isFinite(gst) || gst < 0 || gst > 100) throw new UserError("Enter the GST rate as a percentage, e.g. 18.", "gstPercent");
    const value = parseInput(SETTING_SCHEMAS.messaging, {
      dailyLimit: int(f, "dailyLimit", "the daily limit"),
      pricesMillipaise: {
        utility: price(f, "priceUtility", "utility"),
        marketing: price(f, "priceMarketing", "marketing"),
        service: price(f, "priceService", "service"),
        authentication: price(f, "priceAuthentication", "authentication"),
      },
      gstBasisPoints: Math.round(gst * 100),
      monthlyOfferCapPaise: rupees(f, "monthlyOfferCap", "the monthly cap"),
    });
    await updateSetting(getDb(), actor, "messaging", value);
    return done("Messaging settings saved.");
  }, f);
}

export async function saveKeywordsAction(_prev: FormState, f: FormData): Promise<FormState> {
  return handleAction(async () => {
    const actor = await admin();
    const lines = (k: string) => [...new Set(text(f, k).split(/[\n,]+/).map((s) => s.trim()).filter(Boolean))];
    const value = parseInput(SETTING_SCHEMAS.keywords, { optOut: lines("optOut"), optIn: lines("optIn") });
    await updateSetting(getDb(), actor, "keywords", value);
    return done("Keywords saved.");
  }, f);
}

// Users ---------------------------------------------------------------------

export async function createUserAction(_prev: FormState, f: FormData): Promise<FormState> {
  return handleAction(async () => {
    const actor = await admin();
    const role = text(f, "role") === "admin" ? "admin" : "staff";
    await createUser(getDb(), actor, { name: text(f, "name"), username: text(f, "username"), password: String(f.get("password") ?? ""), role });
    revalidatePath("/settings/users");
    return { ok: true, message: `Account created. Give ${text(f, "name")} their username and password.` };
  }, f);
}

export async function updateUserAction(_prev: FormState, f: FormData): Promise<FormState> {
  return handleAction(async () => {
    const actor = await admin();
    await updateUser(getDb(), actor, text(f, "userId"), { name: text(f, "name"), role: text(f, "role") === "admin" ? "admin" : "staff" });
    revalidatePath("/settings/users");
    return { ok: true, message: "User saved." };
  }, f);
}

export async function resetPasswordAction(_prev: FormState, f: FormData): Promise<FormState> {
  return handleAction(async () => {
    const actor = await admin();
    await resetPassword(getDb(), actor, text(f, "userId"), String(f.get("password") ?? ""));
    revalidatePath("/settings/users");
    return { ok: true, message: "Password reset. They have been signed out everywhere." };
  });
}

export async function setUserActiveAction(_prev: FormState, f: FormData): Promise<FormState> {
  return handleAction(async () => {
    const actor = await admin();
    const active = f.get("active") === "1";
    await setUserActive(getDb(), actor, text(f, "userId"), active);
    revalidatePath("/settings/users");
    return { ok: true, message: active ? "User reactivated." : "User deactivated and signed out." };
  });
}

// Lists ---------------------------------------------------------------------

const kindOf = (f: FormData): ListKind => (text(f, "kind") === "brand" ? "brand" : "lender");

export async function addListEntryAction(_prev: FormState, f: FormData): Promise<FormState> {
  return handleAction(async () => {
    const actor = await admin();
    await addEntry(getDb(), actor, kindOf(f), text(f, "name"));
    revalidatePath("/settings/lists");
    return { ok: true, message: "Added." };
  }, f);
}

export async function setListEntryActiveAction(_prev: FormState, f: FormData): Promise<FormState> {
  return handleAction(async () => {
    const actor = await admin();
    await setEntryActive(getDb(), actor, kindOf(f), Number(f.get("id")), f.get("active") === "1");
    revalidatePath("/settings/lists");
    return { ok: true, message: f.get("active") === "1" ? "Shown in lists again." : "Hidden from lists. Existing records keep it." };
  });
}

export async function saveListAliasesAction(_prev: FormState, f: FormData): Promise<FormState> {
  return handleAction(async () => {
    const actor = await admin();
    const id = Number(f.get("id"));
    if (!Number.isInteger(id) || id <= 0) throw new UserError("Reload the page and try again.");
    await setEntryAliases(getDb(), actor, kindOf(f), id, text(f, "aliases").split(/[,\n]+/));
    revalidatePath("/settings/lists");
    return { ok: true, message: "Other names saved." };
  }, f);
}

// Templates -----------------------------------------------------------------

function templateInput(f: FormData) {
  const variables = [];
  for (let i = 1; i <= 10; i++) {
    const source = text(f, `var${i}`);
    if (!source) continue;
    variables.push({ source, label: text(f, `label${i}`) });
  }
  return parseInput(templateInputSchema, {
    name: text(f, "name"),
    metaName: text(f, "metaName") || text(f, "name"),
    language: text(f, "language"),
    metaLanguageCode: text(f, "metaLanguageCode"),
    gupshupTemplateId: text(f, "gupshupTemplateId"),
    category: text(f, "category"),
    body: String(f.get("body") ?? ""),
    variables,
    headerType: text(f, "headerType") || "none",
    buttonText: text(f, "buttonText"),
    active: f.get("active") === "on",
  });
}

export async function saveTemplateAction(_prev: FormState, f: FormData): Promise<FormState> {
  const result = await handleAction(async () => {
    const actor = await admin();
    const id = text(f, "id");
    if (/^\d+$/.test(id)) await updateTemplate(getDb(), actor, Number(id), templateInput(f));
    else await createTemplate(getDb(), actor, templateInput(f));
  }, f);
  if (!result?.ok) return result;
  revalidatePath("/settings/templates");
  redirect("/settings/templates?saved=1", RedirectType.replace);
}
