/** Helpers for database tests: a freshly migrated database and small fixtures. */
import { randomUUID } from "node:crypto";
import { sql } from "drizzle-orm";
import { DEFAULT_SLABS } from "@/lib/slabs";
import type { Actor } from "@/server/actor";
import { createDb, setDb, type Db } from "@/server/db";
import { runMigrations } from "@/server/db/migrate";
import { brands, lenders, messageTemplates, rewardSlabs, users } from "@/server/db/schema";
import { resetEnvCache } from "@/server/env";

export type TestContext = {
  db: Db;
  close: () => Promise<void>;
  admin: Actor;
  staff: Actor;
  lenderId: number;
  brandId: number;
};

export async function freshDatabase(): Promise<TestContext> {
  resetEnvCache();
  const holder = createDb(process.env.DATABASE_URL!, 6);
  setDb(holder);
  const { db, pool } = holder;
  await db.execute(sql`drop schema if exists pgboss cascade`);
  await db.execute(sql`drop schema if exists drizzle cascade`);
  await db.execute(sql`drop schema if exists public cascade`);
  await db.execute(sql`create schema public`);
  await runMigrations(db, pool);

  const [lender] = await db.insert(lenders).values([{ name: "Bajaj Finance" }, { name: "HDB Financial Services" }]).returning();
  const [brand] = await db.insert(brands).values([{ name: "Samsung" }, { name: "Vivo" }]).returning();
  await db.insert(rewardSlabs).values(DEFAULT_SLABS);
  const adminId = randomUUID();
  const staffId = randomUUID();
  await db.insert(users).values([
    { id: adminId, name: "Test Admin", email: "admin@users.invalid", username: "admin", role: "admin" },
    { id: staffId, name: "Test Staff", email: "staff@users.invalid", username: "staff", role: "staff" },
  ]);
  return {
    db,
    close: async () => {
      setDb(undefined);
      await pool.end();
    },
    admin: { id: adminId, role: "admin", name: "Test Admin" },
    staff: { id: staffId, role: "staff", name: "Test Staff" },
    lenderId: lender!.id,
    brandId: brand!.id,
  };
}

export async function addTemplates(db: Db) {
  const reminderVars = [
    { source: "customer_name" as const, label: "Name" },
    { source: "emi_amount" as const, label: "EMI" },
    { source: "phone_model" as const, label: "Phone" },
    { source: "lender" as const, label: "Lender" },
    { source: "due_date" as const, label: "Due" },
  ];
  return db
    .insert(messageTemplates)
    .values([
      {
        name: "emi_reminder", language: "en", metaName: "emi_reminder", metaLanguageCode: "en", category: "utility", purpose: "emi_reminder",
        body: "Hi {{1}}, the EMI of ₹{{2}} for your {{3}} with {{4}} is due on {{5}}.", variables: reminderVars,
      },
      {
        name: "new_model_offer", language: "en", metaName: "new_model_offer", metaLanguageCode: "en", category: "marketing", purpose: "offer",
        body: "Hi {{1}}, the new {{2}} is here. Reply STOP to stop offers.",
        variables: [{ source: "customer_name", label: "Name" }, { source: "text", label: "Model" }],
      },
    ])
    .returning();
}

let mobileSeq = 0;
/** A synthetic mobile number in the +91 90000 xxxxx test range. */
export function testMobile(): string {
  mobileSeq += 1;
  return `+919000${String(90_000 + mobileSeq).padStart(6, "0")}`;
}

export function customerInput(overrides: Record<string, unknown> = {}) {
  return {
    name: "Test Customer",
    mobile: testMobile(),
    altMobile: null,
    address: null,
    dob: null,
    language: "en" as const,
    notes: null,
    // Most tests send reminders; tests about consent turn this off.
    remindersOptIn: true,
    remindersOptInSource: "Signed at counter",
    offersOptIn: false,
    offersOptInSource: null,
    optOut: false,
    optOutReason: null,
    ...overrides,
  };
}

let imeiSeq = 500_000;
export function testImei(): string {
  const body = `35209900${String(imeiSeq++).padStart(6, "0")}`;
  for (let d = 0; d <= 9; d++) {
    const candidate = `${body}${d}`;
    let sum = 0;
    for (let i = 0; i < 15; i++) {
      let n = Number(candidate[14 - i]);
      if (i % 2 === 1) {
        n *= 2;
        if (n > 9) n -= 9;
      }
      sum += n;
    }
    if (sum % 10 === 0) return candidate;
  }
  throw new Error("unreachable");
}

let billSeq = 1;
export function purchaseInput(overrides: Record<string, unknown> = {}) {
  return {
    billNo: `T/${billSeq++}`,
    purchaseDate: "2026-11-01",
    isPhone: true,
    brandId: null,
    model: "Galaxy A35",
    variant: "8/128",
    colour: "Blue",
    imei1: testImei(),
    imei2: null,
    amount: 15_000_00,
    paymentType: "cash" as const,
    lenderId: null,
    agreementNo: null,
    downPayment: null,
    emiAmount: null,
    tenureMonths: null,
    advanceEmis: null,
    firstDueDate: null,
    paidAmount: null,
    ...overrides,
  };
}
