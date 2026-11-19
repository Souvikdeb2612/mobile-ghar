/** Registry of WhatsApp templates approved in WhatsApp Manager (SPEC §3.4). */
import { and, asc, eq } from "drizzle-orm";
import { z } from "zod";
import { LANGUAGE_CODES, type Language } from "@/lib/schemas";
import { templateProblems } from "@/lib/templates";
import { assertCan, type Actor } from "../actor";
import { audit, diff, snapshot } from "../audit";
import type { Db, DbOrTx } from "../db";
import { messageTemplates, type TemplateVariable } from "../db/schema";
import { NotFoundError, UserError } from "../errors";

export type Template = typeof messageTemplates.$inferSelect;

const templateName = z
  .string()
  .trim()
  .regex(/^[a-z0-9_]{1,512}$/, "Use lower-case letters, numbers and underscores, as in WhatsApp Manager.");

export const templateInputSchema = z.object({
  name: templateName,
  metaName: templateName,
  language: z.enum(LANGUAGE_CODES as [Language, ...Language[]]),
  metaLanguageCode: z
    .string()
    .trim()
    .regex(/^[a-z]{2,3}(_[A-Z]{2})?$/, "Use the language code from WhatsApp Manager, e.g. en, en_US, hi or bn."),
  category: z.enum(["utility", "marketing"]),
  gupshupTemplateId: z
    .string()
    .trim()
    .regex(/^$|^[A-Za-z0-9-]{6,64}$/, "Copy the template ID from the Gupshup console, e.g. 6b9c1f0e-….")
    .transform((v) => (v === "" ? null : v))
    .nullable(),
  body: z.string().trim().min(1, "Paste the template body from WhatsApp Manager.").max(1024),
  variables: z.array(
    z.object({
      source: z.enum(["customer_name", "phone_model", "emi_amount", "due_date", "lender", "text"]),
      label: z.string().trim().max(60),
    }),
  ),
  headerType: z.enum(["none", "image", "video"]),
  buttonText: z
    .string()
    .trim()
    .max(25)
    .transform((v) => (v === "" ? null : v))
    .nullable(),
  active: z.boolean(),
});

export type TemplateInput = z.infer<typeof templateInputSchema>;

function validate(input: TemplateInput) {
  const problems = templateProblems(input.body, input.variables as TemplateVariable[], input.category);
  if (input.category === "utility" && input.headerType !== "none") {
    problems.push("Reminder templates don't use image or video headers.");
  }
  if (problems.length) throw new UserError(problems[0]!);
}

const purposeFor = (category: "utility" | "marketing"): "emi_reminder" | "offer" =>
  category === "utility" ? "emi_reminder" : "offer";

export async function listTemplates(db: DbOrTx) {
  return db.select().from(messageTemplates).orderBy(asc(messageTemplates.category), asc(messageTemplates.name), asc(messageTemplates.language));
}

export async function getTemplate(db: DbOrTx, id: number) {
  const [row] = await db.select().from(messageTemplates).where(eq(messageTemplates.id, id));
  return row ?? null;
}

export async function createTemplate(db: Db, actor: Actor, input: TemplateInput): Promise<number> {
  assertCan(actor, "manageSettings");
  validate(input);
  return db.transaction(async (tx) => {
    const [row] = await tx
      .insert(messageTemplates)
      .values({ ...input, purpose: purposeFor(input.category) })
      .returning();
    await audit(tx, actor, { action: "template.added", entity: "template", entityId: row!.id, after: snapshot(row!) });
    return row!.id;
  });
}

export async function updateTemplate(db: Db, actor: Actor, id: number, input: TemplateInput): Promise<void> {
  assertCan(actor, "manageSettings");
  validate(input);
  await db.transaction(async (tx) => {
    const [existing] = await tx.select().from(messageTemplates).where(eq(messageTemplates.id, id)).for("update");
    if (!existing) throw new NotFoundError();
    const next = { ...input, purpose: purposeFor(input.category) };
    const changes = diff(snapshot(existing), snapshot({ ...existing, ...next }));
    if (!changes) return;
    await tx.update(messageTemplates).set(next).where(eq(messageTemplates.id, id));
    await audit(tx, actor, { action: "template.updated", entity: "template", entityId: id, ...changes });
  });
}

/**
 * The active template for a purpose in the customer's language, falling back
 * to English (SPEC §3.4). For offers, `name` picks the template.
 */
export async function resolveTemplate(
  db: DbOrTx,
  purpose: "emi_reminder" | "offer",
  language: Language,
  name?: string,
): Promise<Template | null> {
  const rows = await db
    .select()
    .from(messageTemplates)
    .where(
      and(
        eq(messageTemplates.purpose, purpose),
        eq(messageTemplates.active, true),
        name ? eq(messageTemplates.name, name) : undefined,
      ),
    )
    .orderBy(asc(messageTemplates.id));
  return rows.find((t) => t.language === language) ?? rows.find((t) => t.language === "en") ?? null;
}

/** Offer templates grouped by name, with the languages each one is registered in. */
export async function offerTemplateGroups(db: DbOrTx) {
  const rows = await db
    .select()
    .from(messageTemplates)
    .where(and(eq(messageTemplates.purpose, "offer"), eq(messageTemplates.active, true)))
    .orderBy(asc(messageTemplates.name));
  const groups = new Map<string, Template[]>();
  for (const r of rows) groups.set(r.name, [...(groups.get(r.name) ?? []), r]);
  return [...groups.entries()].map(([name, versions]) => ({
    name,
    versions,
    languages: versions.map((v) => v.language),
    hasEnglish: versions.some((v) => v.language === "en"),
  }));
}
