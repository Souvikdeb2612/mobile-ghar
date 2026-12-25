/**
 * Offers to selected customers (SPEC §3.4, admin only): choose customers,
 * show who is excluded and why, preview, review the cost against the monthly
 * cap, then queue the messages.
 */
import { and, count, desc, eq, inArray, isNull, sql, type SQL } from "drizzle-orm";
import { z } from "zod";
import { customerLabel } from "@/lib/customer-name";
import { isPlainDate } from "@/lib/dates";
import { checkMonthlyCap, estimateCostPaise, formatPaise } from "@/lib/money";
import { LANGUAGE_CODES, type Language } from "@/lib/schemas";
import { cleanParam } from "@/lib/templates";
import { assertCan, type Actor } from "../actor";
import { audit } from "../audit";
import type { Db, DbOrTx } from "../db";
import { ref } from "../db/sql";
import { campaigns, customers, messages, users, type CampaignFilters, type TemplateVariableSource } from "../db/schema";
import { NotFoundError, UserError } from "../errors";
import { offerTemplateGroups, type Template } from "../services/templates";
import { getSetting } from "../settings";
import { offerSpendThisMonth } from "../services/messages";

const plainDate = z.string().refine(isPlainDate, "Enter a valid date.");

export const campaignFiltersSchema = z
  .object({
    brandIds: z.array(z.int().positive()).optional(),
    model: z.string().trim().max(80).optional(),
    lenderIds: z.array(z.int().positive()).optional(),
    paymentType: z.enum(["cash", "finance"]).optional(),
    purchasedFrom: plainDate.optional(),
    purchasedTo: plainDate.optional(),
    activeEmi: z.enum(["yes", "no"]).optional(),
    languages: z.array(z.enum(LANGUAGE_CODES as [Language, ...Language[]])).optional(),
  })
  .refine((f) => !f.purchasedFrom || !f.purchasedTo || f.purchasedFrom <= f.purchasedTo, {
    message: "The 'bought from' date must be before the 'bought to' date.",
    path: ["purchasedTo"],
  });

const likeEscape = (s: string) => s.replace(/[\\%_]/g, (m) => `\\${m}`);
const ids = (list: number[]) => sql.join(list.map((id) => sql`${id}`), sql`, `);

export function audienceConditions(f: CampaignFilters): SQL[] {
  const conds: SQL[] = [isNull(customers.archivedAt)];
  if (f.languages?.length) conds.push(inArray(customers.language, f.languages));
  const p: SQL[] = [];
  if (f.brandIds?.length) p.push(sql`p.brand_id in (${ids(f.brandIds)})`);
  if (f.model) p.push(sql`p.model ilike ${`%${likeEscape(f.model)}%`}`);
  if (f.lenderIds?.length) p.push(sql`p.lender_id in (${ids(f.lenderIds)})`);
  if (f.paymentType) p.push(sql`p.payment_type = ${f.paymentType}`);
  if (f.purchasedFrom) p.push(sql`p.purchase_date >= ${f.purchasedFrom}`);
  if (f.purchasedTo) p.push(sql`p.purchase_date <= ${f.purchasedTo}`);
  if (p.length) {
    conds.push(
      sql`exists (select 1 from purchases p where p.customer_id = ${ref(customers.id)} and p.archived_at is null and ${sql.join(p, sql` and `)})`,
    );
  }
  if (f.activeEmi) {
    const hasActive = sql`exists (select 1 from emi_plans e join purchases p on p.id = e.purchase_id where p.customer_id = ${ref(customers.id)} and e.status = 'active' and e.archived_at is null and p.archived_at is null)`;
    conds.push(f.activeEmi === "yes" ? hasActive : sql`not ${hasActive}`);
  }
  return conds;
}

const agreed = sql`(${customers.optedOutAt} is null and ${customers.offersOptIn})`;
/** Nobody gets a message until the app has their name. */
const eligible = sql`(${agreed} and ${customers.name} is not null)`;

export type AudienceSummary = {
  matched: number;
  recipients: number;
  excluded: { optedOut: number; notOptedIn: number; noName: number; noTemplate: number };
  byLanguage: Record<Language, number>;
};

/** Counts for the selection, with exclusions by reason (SPEC §3.4 step 2). */
export async function audienceSummary(
  db: DbOrTx,
  f: CampaignFilters,
  templateLanguages: Language[] | null,
): Promise<AudienceSummary> {
  const [c] = await db
    .select({
      matched: sql<number>`count(*)::int`,
      optedOut: sql<number>`count(*) filter (where ${customers.optedOutAt} is not null)::int`,
      notOptedIn: sql<number>`count(*) filter (where ${customers.optedOutAt} is null and not ${customers.offersOptIn})::int`,
      noName: sql<number>`count(*) filter (where ${agreed} and ${customers.name} is null)::int`,
      en: sql<number>`count(*) filter (where ${eligible} and ${customers.language} = 'en')::int`,
      hi: sql<number>`count(*) filter (where ${eligible} and ${customers.language} = 'hi')::int`,
      bn: sql<number>`count(*) filter (where ${eligible} and ${customers.language} = 'bn')::int`,
      as: sql<number>`count(*) filter (where ${eligible} and ${customers.language} = 'as')::int`,
    })
    .from(customers)
    .where(and(...audienceConditions(f)));
  const byLanguage = { en: c?.en ?? 0, hi: c?.hi ?? 0, bn: c?.bn ?? 0, as: c?.as ?? 0 };
  let noTemplate = 0;
  if (templateLanguages) {
    const hasEnglish = templateLanguages.includes("en");
    for (const lang of LANGUAGE_CODES) {
      if (!templateLanguages.includes(lang) && !hasEnglish) noTemplate += byLanguage[lang];
    }
  }
  const total = Object.values(byLanguage).reduce((a, b) => a + b, 0);
  return {
    matched: c?.matched ?? 0,
    recipients: total - noTemplate,
    excluded: { optedOut: c?.optedOut ?? 0, notOptedIn: c?.notOptedIn ?? 0, noName: c?.noName ?? 0, noTemplate },
    byLanguage,
  };
}

const latestPhoneSql = sql<string | null>`(select concat_ws(' ', b.name, p.model) from purchases p left join brands b on b.id = p.brand_id where p.customer_id = ${ref(customers.id)} and p.archived_at is null order by p.purchase_date desc, p.id desc limit 1)`;

export async function audienceRecipients(db: DbOrTx, f: CampaignFilters, limit?: number) {
  const query = db
    .select({
      id: customers.id,
      name: customers.name,
      mobile: customers.mobile,
      language: customers.language,
      latestPhone: latestPhoneSql,
    })
    .from(customers)
    .where(and(...audienceConditions(f), eligible))
    .orderBy(customers.id);
  return limit ? query.limit(limit) : query;
}

export type OfferRecipient = Awaited<ReturnType<typeof audienceRecipients>>[number];

/**
 * Text typed for an offer, keyed by the variable's label in the base (English)
 * version. Language versions can number their placeholders differently, so
 * each version reads its text by label, not by number.
 */
export function textByLabel(base: Template, text: Record<string, string>): Record<string, string> {
  const out: Record<string, string> = {};
  base.variables.forEach((v, i) => {
    if (v.source === "text") out[v.label] = text[String(i + 1)] ?? "";
  });
  return out;
}

/** Problems that would put text in the wrong place in some language version. */
export function versionProblems(base: Template, versions: Template[]): string[] {
  const baseLabels = base.variables.filter((v) => v.source === "text").map((v) => v.label);
  const problems: string[] = [];
  if (new Set(baseLabels).size !== baseLabels.length) problems.push("Give each text placeholder in the template a different label (Settings → Templates).");
  for (const version of versions) {
    if (version.id === base.id) continue;
    const labels = version.variables.filter((v) => v.source === "text").map((v) => v.label);
    if (labels.length !== baseLabels.length || labels.some((l) => !baseLabels.includes(l))) {
      problems.push(`The ${version.language} version's text placeholders don't match the main version. Use the same labels in Settings → Templates.`);
    }
  }
  return problems;
}

export function offerParams(template: Template, r: Pick<OfferRecipient, "name" | "latestPhone">, labelText: Record<string, string>): string[] {
  return template.variables.map((v) => {
    const values: Record<TemplateVariableSource, string> = {
      customer_name: customerLabel(r.name),
      phone_model: r.latestPhone || "phone",
      text: labelText[v.label] ?? "",
      emi_amount: "",
      due_date: "",
      lender: "",
    };
    return cleanParam(values[v.source]);
  });
}

export function pickVersion(versions: Template[], language: Language): Template | null {
  return versions.find((t) => t.language === language) ?? versions.find((t) => t.language === "en") ?? null;
}

export const campaignInputSchema = z.object({
  name: z.string().trim().min(1, "Give the offer a name, e.g. Diwali Samsung upgrade.").max(80),
  templateName: z.string().trim().min(1, "Choose a template."),
  filters: campaignFiltersSchema,
  text: z.record(z.string(), z.string().trim().max(200)),
  headerMediaUrl: z
    .string()
    .trim()
    .transform((v) => (v === "" ? undefined : v))
    .pipe(z.url({ protocol: /^https$/, error: "Use a public https:// link to the image or video." }).optional()),
});

export type CampaignInput = z.infer<typeof campaignInputSchema>;

/** Everything the review step shows, computed the same way the send does. */
export async function reviewOffer(db: DbOrTx, input: CampaignInput, now = new Date()) {
  const groups = await offerTemplateGroups(db);
  const group = groups.find((g) => g.name === input.templateName);
  if (!group) throw new UserError("Choose an approved offer template.");
  const summary = await audienceSummary(db, input.filters, group.languages);
  const messaging = await getSetting(db, "messaging");
  // Each message's estimate is rounded to the paisa when it is queued, and
  // spend adds those up; the cap check uses the same figure.
  const perMessagePaise = estimateCostPaise(1, messaging.pricesMillipaise.marketing, messaging.gstBasisPoints);
  const estimatePaise = perMessagePaise * summary.recipients;
  const spentPaise = await offerSpendThisMonth(db, now);
  const cap = checkMonthlyCap(spentPaise, estimatePaise, messaging.monthlyOfferCapPaise);
  const base = group.versions.find((v) => v.language === "en") ?? group.versions[0]!;
  const missingText = base.variables
    .map((v, i) => (v.source === "text" && !input.text[String(i + 1)]?.trim() ? (v.label || `Variable {{${i + 1}}}`) : null))
    .filter((x): x is string => x !== null);
  const needsMedia = group.versions.some((v) => v.headerType !== "none");
  return {
    group,
    base,
    versionProblems: versionProblems(base, group.versions),
    labelText: textByLabel(base, input.text),
    summary,
    estimatePaise,
    spentPaise,
    capPaise: messaging.monthlyOfferCapPaise,
    pricePerMessageMillipaise: messaging.pricesMillipaise.marketing,
    gstBasisPoints: messaging.gstBasisPoints,
    cap,
    missingText,
    needsMedia,
    dailyLimit: messaging.dailyLimit,
  };
}

export async function createCampaign(db: Db, actor: Actor, input: CampaignInput, now = new Date()): Promise<number> {
  assertCan(actor, "sendOffers");
  return db.transaction(async (tx) => {
    // One offer at a time, so two admins can't both squeeze under the cap.
    await tx.execute(sql`select pg_advisory_xact_lock(hashtext('mobile-ghar:offers'))`);
    const review = await reviewOffer(tx, input, now);
    if (review.missingText.length) throw new UserError(`Fill in: ${review.missingText.join(", ")}.`);
    if (review.versionProblems.length) throw new UserError(review.versionProblems[0]!);
    if (review.needsMedia && !input.headerMediaUrl) throw new UserError("This template has an image or video header. Add its link.", "headerMediaUrl");
    if (review.summary.recipients === 0) throw new UserError("No customers in this selection can receive offers.");
    if (!review.cap.allowed) {
      throw new UserError(
        `This offer would cost about ${formatPaise(review.estimatePaise)}, taking this month's offer spend to ${formatPaise(review.cap.afterPaise)}, over the ${formatPaise(review.capPaise)} cap. Narrow the selection or ask the admin to raise the cap in Settings.`,
      );
    }

    const recipients = await audienceRecipients(tx, input.filters);
    const messaging = await getSetting(tx, "messaging");
    const perMessage = estimateCostPaise(1, messaging.pricesMillipaise.marketing, messaging.gstBasisPoints);
    const rows = recipients
      .map((r) => {
        const version = pickVersion(review.group.versions, r.language);
        if (!version) return null;
        return {
          customerId: r.id,
          templateId: version.id,
          category: "marketing" as const,
          toMobile: r.mobile,
          language: version.language,
          params: { body: offerParams(version, r, review.labelText), headerMediaUrl: input.headerMediaUrl },
          estCostPaise: perMessage,
          createdBy: actor.id,
        };
      })
      .filter((r): r is NonNullable<typeof r> => r !== null);

    const [campaign] = await tx
      .insert(campaigns)
      .values({
        name: input.name,
        templateName: input.templateName,
        filters: input.filters,
        params: { text: input.text, headerMediaUrl: input.headerMediaUrl },
        recipientCount: rows.length,
        excludedCounts: review.summary.excluded,
        estCostPaise: perMessage * rows.length,
        status: "queued",
        createdBy: actor.id!,
        sentAt: now,
      })
      .returning({ id: campaigns.id });
    for (let i = 0; i < rows.length; i += 1000) {
      await tx.insert(messages).values(rows.slice(i, i + 1000).map((r) => ({ ...r, campaignId: campaign!.id })));
    }
    await audit(tx, actor, {
      action: "campaign.created",
      entity: "campaign",
      entityId: campaign!.id,
      after: {
        name: input.name,
        template: input.templateName,
        recipients: rows.length,
        excluded: review.summary.excluded,
        estCostPaise: review.estimatePaise,
        filters: input.filters,
      },
    });
    return campaign!.id;
  });
}

export async function cancelCampaign(db: Db, actor: Actor, campaignId: number): Promise<void> {
  assertCan(actor, "sendOffers");
  await db.transaction(async (tx) => {
    const [c] = await tx.select().from(campaigns).where(eq(campaigns.id, campaignId)).for("update");
    if (!c) throw new NotFoundError();
    if (c.status === "done" || c.status === "cancelled") throw new UserError("This offer has already finished.");
    const now = new Date();
    await tx.update(campaigns).set({ status: "cancelled", cancelledAt: now, cancelledBy: actor.id }).where(eq(campaigns.id, campaignId));
    const skipped = await tx
      .update(messages)
      .set({ status: "skipped", errorCode: "campaign_cancelled", errorTitle: "Offer cancelled" })
      .where(and(eq(messages.campaignId, campaignId), eq(messages.status, "queued")))
      .returning({ id: messages.id });
    await audit(tx, actor, {
      action: "campaign.cancelled",
      entity: "campaign",
      entityId: campaignId,
      before: { status: c.status },
      after: { status: "cancelled", notSent: skipped.length },
    });
  });
}

export async function listCampaigns(db: DbOrTx) {
  return db
    .select({
      campaign: campaigns,
      createdByName: users.name,
      sent: sql<number>`(select count(*)::int from messages m where m.campaign_id = ${ref(campaigns.id)} and m.status in ('sent','delivered','read'))`,
      queued: sql<number>`(select count(*)::int from messages m where m.campaign_id = ${ref(campaigns.id)} and m.status = 'queued')`,
    })
    .from(campaigns)
    .leftJoin(users, eq(users.id, campaigns.createdBy))
    .orderBy(desc(campaigns.createdAt))
    .limit(100);
}

export async function getCampaignDetail(db: DbOrTx, campaignId: number) {
  const [row] = await db
    .select({ campaign: campaigns, createdByName: users.name })
    .from(campaigns)
    .leftJoin(users, eq(users.id, campaigns.createdBy))
    .where(eq(campaigns.id, campaignId));
  if (!row) return null;
  const byStatus = await db
    .select({ status: messages.status, n: count() })
    .from(messages)
    .where(eq(messages.campaignId, campaignId))
    .groupBy(messages.status);
  return { ...row, byStatus: Object.fromEntries(byStatus.map((s) => [s.status, s.n])) as Record<string, number> };
}
