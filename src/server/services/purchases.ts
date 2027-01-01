import { billingConsent } from "../services/billing-consent";
/** Purchases (SPEC §3.2), each with an optional EMI plan for finance sales. */
import { and, desc, eq, inArray, ne, or } from "drizzle-orm";
import { customerLabel } from "@/lib/customer-name";
import { formatImei } from "@/lib/imei";
import { emiTermsFromPurchase, type PurchaseInput } from "@/lib/schemas";
import { assertCan, type Actor } from "../actor";
import { audit, diff, snapshot } from "../audit";
import type { Db, DbOrTx } from "../db";
import { brands, customers, emiPlans, lenders, messages, purchaseImeis, purchases, vouchers } from "../db/schema";
import { NotFoundError, UserError } from "../errors";
import { insertPlan, updatePlanTerms } from "./emis";

export type Purchase = typeof purchases.$inferSelect;

const AUDITED = [
  "customerId",
  "billNo",
  "purchaseDate",
  "brandId",
  "model",
  "variant",
  "colour",
  "isPhone",
  "imei1",
  "imei2",
  "amountPaise",
  "paymentType",
  "lenderId",
] as const;

export function purchaseAuditView(p: Partial<Purchase>): Record<string, unknown> {
  const out: Record<string, unknown> = {};
  for (const k of AUDITED) if (k in p) out[k] = p[k];
  return snapshot(out);
}

/** Throws a clear error if either IMEI is already used by another purchase. */
export async function assertImeisFree(tx: DbOrTx, imeis: Array<string | null>, exceptPurchaseId?: number) {
  const wanted = imeis.filter((i): i is string => Boolean(i));
  if (wanted.length === 0) return;
  const clash = await tx
    .select({ imei: purchaseImeis.imei, billNo: purchases.billNo, customerName: customers.name })
    .from(purchaseImeis)
    .innerJoin(purchases, eq(purchases.id, purchaseImeis.purchaseId))
    .innerJoin(customers, eq(customers.id, purchases.customerId))
    .where(
      and(
        inArray(purchaseImeis.imei, wanted),
        exceptPurchaseId ? ne(purchaseImeis.purchaseId, exceptPurchaseId) : undefined,
      ),
    )
    .limit(1);
  if (clash[0]) {
    const c = clash[0];
    throw new UserError(
      `IMEI ${formatImei(c.imei)} is already recorded on bill ${c.billNo} (${customerLabel(c.customerName)}).`,
      c.imei === imeis[0] ? "imei1" : "imei2",
    );
  }
}

async function assertListIds(tx: DbOrTx, input: PurchaseInput) {
  if (input.brandId) {
    const [b] = await tx.select({ id: brands.id }).from(brands).where(eq(brands.id, input.brandId));
    if (!b) throw new UserError("Choose a brand from the list.", "brandId");
  }
  if (input.lenderId) {
    const [l] = await tx.select({ id: lenders.id }).from(lenders).where(eq(lenders.id, input.lenderId));
    if (!l) throw new UserError("Choose a finance company from the list.", "lenderId");
  }
}

function purchaseValues(input: PurchaseInput) {
  return {
    billNo: input.billNo,
    purchaseDate: input.purchaseDate,
    isPhone: input.isPhone,
    brandId: input.brandId,
    model: input.model,
    variant: input.variant,
    colour: input.colour,
    imei1: input.imei1,
    imei2: input.imei2,
    amountPaise: input.amount,
    paymentType: input.paymentType,
    lenderId: input.paymentType === "finance" ? input.lenderId : null,
  };
}

export async function createPurchase(db: DbOrTx, actor: Actor, customerId: number, input: PurchaseInput, billingMobile = ""): Promise<number> {
  assertCan(actor, "editRecords");
  return db.transaction(async (tx) => {
    const [customer] = await tx.select().from(customers).where(eq(customers.id, customerId)).for("update");
    if (!customer) throw new NotFoundError("That customer doesn't exist.");
    if (customer.archivedAt) throw new UserError("This customer is archived. Ask the admin to restore the record first.");
    await assertListIds(tx, input);
    await assertImeisFree(tx, [input.imei1, input.imei2]);

    const [row] = await tx
      .insert(purchases)
      .values({ customerId, ...purchaseValues(input), createdBy: actor.id })
      .returning();
    await audit(tx, actor, {
      action: "purchase.created",
      entity: "purchase",
      entityId: row!.id,
      customerId,
      after: purchaseAuditView(row!),
    });
    const terms = emiTermsFromPurchase(input);
    if (input.paymentType === "finance") {
      if (!terms) throw new UserError("Fill in the EMI details for this finance purchase.");
      await insertPlan(tx, actor, row!.id, customerId, terms);
    }
    await billingConsent(tx, actor, row!, billingMobile);
    return row!.id;
  });
}

export async function updatePurchase(db: Db, actor: Actor, purchaseId: number, input: PurchaseInput): Promise<void> {
  assertCan(actor, "editRecords");
  await db.transaction(async (tx) => {
    const [existing] = await tx.select().from(purchases).where(eq(purchases.id, purchaseId)).for("update");
    if (!existing) throw new NotFoundError();
    if (existing.archivedAt) throw new UserError("This purchase is archived. Ask the admin to restore it first.");
    await assertListIds(tx, input);
    await assertImeisFree(tx, [input.imei1, input.imei2], purchaseId);

    const [plan] = await tx.select().from(emiPlans).where(eq(emiPlans.purchaseId, purchaseId));
    if (plan && input.paymentType === "cash") {
      throw new UserError(
        "This purchase has an EMI plan, so it can't be changed to cash. Ask the admin to archive the plan first.",
        "paymentType",
      );
    }

    const next = purchaseValues(input);
    const changes = diff(purchaseAuditView(existing), purchaseAuditView({ ...existing, ...next }));
    if (changes) {
      await tx.update(purchases).set(next).where(eq(purchases.id, purchaseId));
      if (next.billNo !== existing.billNo) {
        // Keep "one voucher per bill" and "never on the earning bill" right after a correction.
        await tx
          .update(vouchers)
          .set({ issueBillNo: next.billNo })
          .where(and(eq(vouchers.issuePurchaseId, purchaseId), ne(vouchers.status, "cancelled")));
      }
      await audit(tx, actor, {
        action: "purchase.updated",
        entity: "purchase",
        entityId: purchaseId,
        customerId: existing.customerId,
        ...changes,
      });
    }

    if (input.paymentType === "finance") {
      const terms = emiTermsFromPurchase(input);
      if (!terms) throw new UserError("Fill in the EMI details for this finance purchase.");
      // The paid amount changes only through "Update paid amount" or imports, so a
      // purchase form opened earlier can't put back an old value.
      if (plan) await updatePlanTerms(tx, actor, plan.id, terms, { keepPaid: true });
      else await insertPlan(tx, actor, purchaseId, existing.customerId, terms);
    }
  });
}

export async function setPurchaseArchived(db: DbOrTx, actor: Actor, purchaseId: number, archived: boolean): Promise<void> {
  assertCan(actor, "archive");
  await db.transaction(async (tx) => {
    const [existing] = await tx.select().from(purchases).where(eq(purchases.id, purchaseId)).for("update");
    if (!existing) throw new NotFoundError();
    if (Boolean(existing.archivedAt) === archived) return;
    const archivedAt = archived ? new Date() : null;
    await tx.update(purchases).set({ archivedAt }).where(eq(purchases.id, purchaseId));
    if (archived) {
      await tx
        .update(messages)
        .set({ status: "skipped", errorCode: "archived", errorTitle: "Purchase archived" })
        .where(
          and(
            eq(messages.status, "queued"),
            inArray(messages.emiPlanId, tx.select({ id: emiPlans.id }).from(emiPlans).where(eq(emiPlans.purchaseId, purchaseId))),
          ),
        );
    }
    await audit(tx, actor, {
      action: archived ? "purchase.archived" : "purchase.restored",
      entity: "purchase",
      entityId: purchaseId,
      customerId: existing.customerId,
      before: { archivedAt: existing.archivedAt?.toISOString() ?? null },
      after: { archivedAt: archivedAt?.toISOString() ?? null },
    });
  });
}

export async function getPurchaseWithPlan(db: DbOrTx, purchaseId: number) {
  const [row] = await db
    .select({ purchase: purchases, plan: emiPlans, customerName: customers.name, customerArchivedAt: customers.archivedAt })
    .from(purchases)
    .innerJoin(customers, eq(customers.id, purchases.customerId))
    .leftJoin(emiPlans, eq(emiPlans.purchaseId, purchases.id))
    .where(eq(purchases.id, purchaseId));
  return row ?? null;
}

/** Purchases matching a bill number or IMEI, for picking the bill a voucher is used on. */
export async function findPurchasesByBillOrImei(db: DbOrTx, raw: string) {
  const q = raw.replace(/\s+/g, "").toUpperCase();
  if (!q) return [];
  return db
    .select({
      id: purchases.id,
      billNo: purchases.billNo,
      purchaseDate: purchases.purchaseDate,
      model: purchases.model,
      brandName: brands.name,
      amountPaise: purchases.amountPaise,
      isPhone: purchases.isPhone,
      customerId: customers.id,
      customerName: customers.name,
      archivedAt: purchases.archivedAt,
    })
    .from(purchases)
    .innerJoin(customers, eq(customers.id, purchases.customerId))
    .leftJoin(brands, eq(brands.id, purchases.brandId))
    .where(or(eq(purchases.billNo, q), eq(purchases.imei1, q), eq(purchases.imei2, q)))
    .orderBy(desc(purchases.purchaseDate))
    .limit(20);
}

export function describePurchase(p: { brandName?: string | null; model?: string | null; variant?: string | null }): string {
  const name = [p.brandName, p.model].filter(Boolean).join(" ");
  return (name || "Item") + (p.variant ? ` (${p.variant})` : "");
}

