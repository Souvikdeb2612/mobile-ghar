/**
 * Admin settings (SPEC §3.7), stored as JSON in the settings table and
 * validated on every read. Missing or invalid values fall back to the
 * defaults below, which are the SPEC defaults (including the open questions
 * in SPEC §9).
 */
import { eq } from "drizzle-orm";
import { z } from "zod";
import { DEFAULT_OPT_IN_KEYWORDS, DEFAULT_OPT_OUT_KEYWORDS } from "@/lib/keywords";
import { assertCan, type Actor } from "./actor";
import { audit } from "./audit";
import type { DbOrTx } from "./db";
import { settings } from "./db/schema";
import { log } from "./log";

const timeOfDay = z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/, "Use the 24-hour format HH:MM, e.g. 10:00");
const keyword = z.string().trim().min(1).max(40);

export const SETTING_SCHEMAS = {
  rewards: z.object({
    /** Months a voucher stays valid after it is issued. */
    validityMonths: z.int().min(1).max(60),
    /** SPEC §9 Q3: finance purchases earn vouchers. */
    financePurchasesEarn: z.boolean(),
    /** Where a voucher can be used (SPEC §9 Q4: the client's offer is for the next phone). */
    redeemOn: z.enum(["any", "phone"]),
  }),
  reminders: z.object({
    daysBefore: z.int().min(1).max(15),
    sendTime: timeOfDay,
    secondOnDueDate: z.boolean(),
  }),
  messaging: z.object({
    /** Different customers the business can start conversations with in 24 hours. */
    dailyLimit: z.int().min(1).max(10_000_000),
    /** Meta's price per message, before GST, in millipaise (₹1 = 100,000). */
    pricesMillipaise: z.object({
      utility: z.int().min(0),
      marketing: z.int().min(0),
      service: z.int().min(0),
      authentication: z.int().min(0),
    }),
    gstBasisPoints: z.int().min(0).max(10_000),
    /** Spending cap for offers each calendar month (IST). */
    monthlyOfferCapPaise: z.int().min(0),
  }),
  keywords: z.object({
    optOut: z.array(keyword).min(1, "Keep at least one opt-out keyword"),
    optIn: z.array(keyword),
  }),
} as const;

export type SettingKey = keyof typeof SETTING_SCHEMAS;
export type SettingValue<K extends SettingKey> = z.infer<(typeof SETTING_SCHEMAS)[K]>;

export const SETTING_DEFAULTS: { [K in SettingKey]: SettingValue<K> } = {
  rewards: { validityMonths: 6, financePurchasesEarn: true, redeemOn: "phone" },
  reminders: { daysBefore: 3, sendTime: "10:00", secondOnDueDate: false },
  messaging: {
    dailyLimit: 250,
    // Meta's INR rate card from 1 Oct 2026 (docs/whatsapp.md).
    pricesMillipaise: { utility: 11_500, marketing: 86_310, service: 11_500, authentication: 11_500 },
    gstBasisPoints: 1_800,
    monthlyOfferCapPaise: 1_000_00,
  },
  keywords: { optOut: DEFAULT_OPT_OUT_KEYWORDS, optIn: DEFAULT_OPT_IN_KEYWORDS },
};

export async function getSetting<K extends SettingKey>(db: DbOrTx, key: K): Promise<SettingValue<K>> {
  const [row] = await db.select({ value: settings.value }).from(settings).where(eq(settings.key, key));
  if (!row) return SETTING_DEFAULTS[key];
  const parsed = SETTING_SCHEMAS[key].safeParse(row.value);
  if (!parsed.success) {
    log.warn("Invalid stored setting; using default", { key });
    return SETTING_DEFAULTS[key];
  }
  return parsed.data as SettingValue<K>;
}

export async function getSettings(db: DbOrTx): Promise<{ [K in SettingKey]: SettingValue<K> }> {
  const rows = await db.select().from(settings);
  const out = { ...SETTING_DEFAULTS } as { [K in SettingKey]: SettingValue<K> };
  for (const row of rows) {
    if (!(row.key in SETTING_SCHEMAS)) continue;
    const key = row.key as SettingKey;
    const parsed = SETTING_SCHEMAS[key].safeParse(row.value);
    if (parsed.success) (out as Record<string, unknown>)[key] = parsed.data;
  }
  return out;
}

export async function updateSetting<K extends SettingKey>(
  tx: DbOrTx,
  actor: Actor,
  key: K,
  value: SettingValue<K>,
): Promise<void> {
  assertCan(actor, "manageSettings");
  const parsed = SETTING_SCHEMAS[key].parse(value);
  const before = await getSetting(tx, key);
  if (JSON.stringify(before) === JSON.stringify(parsed)) return;
  await tx
    .insert(settings)
    .values({ key, value: parsed, updatedBy: actor.id })
    .onConflictDoUpdate({ target: settings.key, set: { value: parsed, updatedBy: actor.id, updatedAt: new Date() } });
  await audit(tx, actor, {
    action: "settings.updated",
    entity: "settings",
    entityId: key,
    before: before as Record<string, unknown>,
    after: parsed as Record<string, unknown>,
  });
}

// Column mappings for imports are remembered per import kind (SPEC §3.8).

const mappingKey = (kind: string) => `import_mapping:${kind}`;
const mappingSchema = z.record(z.string(), z.string());

export async function getImportMapping(db: DbOrTx, kind: string): Promise<Record<string, string>> {
  const [row] = await db.select({ value: settings.value }).from(settings).where(eq(settings.key, mappingKey(kind)));
  const parsed = mappingSchema.safeParse(row?.value ?? {});
  return parsed.success ? parsed.data : {};
}

export async function saveImportMapping(
  tx: DbOrTx,
  actor: Actor,
  kind: string,
  mapping: Record<string, string>,
): Promise<void> {
  const key = mappingKey(kind);
  const before = await getImportMapping(tx, kind);
  if (JSON.stringify(before) === JSON.stringify(mapping)) return;
  await tx
    .insert(settings)
    .values({ key, value: mapping, updatedBy: actor.id })
    .onConflictDoUpdate({ target: settings.key, set: { value: mapping, updatedBy: actor.id, updatedAt: new Date() } });
  await audit(tx, actor, { action: "settings.updated", entity: "settings", entityId: key, before, after: mapping });
}
