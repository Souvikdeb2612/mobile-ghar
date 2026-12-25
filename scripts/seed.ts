/**
 * Synthetic seed data for development and demos. NEVER real customer data.
 *
 *   npm run db:seed                       # 2,000 customers
 *   npm run db:seed -- --customers=30000  # for search testing (SPEC §10)
 *
 * Wipes the database first. Refuses to run with APP_ENV=production or against
 * a database that isn't on this machine (pass --allow-remote to override).
 *
 * Mobile numbers are +91 90000 xxxxx and IMEIs are Luhn-valid but made up.
 */
import { randomUUID } from "node:crypto";
import { sql } from "drizzle-orm";
import { argValue, hasFlag, openScriptDb } from "./_db";
import { addDays, addMonthsClamped, istToUtc, todayIST, type PlainDate } from "@/lib/dates";
import { derivePlanState } from "@/lib/emi";
import { luhnCheckDigit } from "@/lib/imei";
import { DEFAULT_SLABS, findSlab } from "@/lib/slabs";
import { runMigrations } from "@/server/db/migrate";
import {
  accounts,
  brands,
  customers,
  emiPlans,
  lenders,
  messages,
  messageTemplates,
  purchases,
  rewardSlabs,
  users,
  vouchers,
} from "@/server/db/schema";
import { getEnv } from "@/server/env";
import { hashPassword } from "@/server/passwords";
import { SEED_BRAND_ALIASES, SEED_BRANDS, SEED_LENDER_ALIASES, SEED_LENDERS } from "@/server/services/reference";

// ---------------------------------------------------------------------------
// Deterministic randomness, so every run produces the same data.
// ---------------------------------------------------------------------------

let seed = 20261106;
function rand(): number {
  seed |= 0;
  seed = (seed + 0x6d2b79f5) | 0;
  let t = Math.imul(seed ^ (seed >>> 15), 1 | seed);
  t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
  return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
}
const pick = <T>(list: readonly T[]): T => list[Math.floor(rand() * list.length)]!;
const chance = (p: number) => rand() < p;
const between = (min: number, max: number) => min + Math.floor(rand() * (max - min + 1));

const FIRST_NAMES = [
  "Rahul", "Ankita", "Bikash", "Priyanka", "Debasish", "Moumita", "Rupam", "Sangeeta", "Arijit", "Nandini",
  "Sourav", "Rimpi", "Kunal", "Bidisha", "Manash", "Pallabi", "Pranjal", "Jyoti", "Dipankar", "Barnali",
  "Imran", "Nasrin", "Abdul", "Salma", "Rakesh", "Pooja", "Sanjib", "Mitali", "Hemanta", "Rina",
  "Subhajit", "Tanushree", "Amit", "Sneha", "Rajdeep", "Ishita", "Joydeep", "Puja", "Animesh", "Sharmistha",
  "Faruk", "Rubina", "Bijoy", "Kakoli", "Nilotpal", "Shampa", "Tapan", "Rumi", "Utpal", "Mousumi",
];
const SURNAMES = [
  "Das", "Deb", "Nath", "Paul", "Roy", "Sinha", "Choudhury", "Dutta", "Barman", "Laskar",
  "Barbhuiya", "Mazumder", "Bhattacharjee", "Sharma", "Singh", "Ahmed", "Uddin", "Purkayastha", "Dey", "Ghosh",
  "Saha", "Malakar", "Rajkumar", "Talukdar", "Chakraborty", "Sen", "Biswas", "Hussain", "Kar", "Acharjee",
];
const LOCALITIES = [
  "Ambikapatty", "Tarapur", "Rangirkhari", "Malugram", "Meherpur", "Itkhola", "Udharbond Road", "Premtala",
  "Janiganj", "Hospital Road", "Link Road", "Sonai Road", "Kanakpur", "Ghungoor", "Bilpar", "Narsingtola",
];
const COLOURS = ["Black", "Blue", "Green", "Silver", "Gold", "Purple", "White", "Mint"];
const VARIANTS = ["4/64", "4/128", "6/128", "8/128", "8/256", "12/256"];

/** Models per brand with a typical price in rupees. */
const MODELS: Record<string, Array<[string, number]>> = {
  Apple: [["iPhone 13", 49_900], ["iPhone 15", 69_900], ["iPhone 16", 79_900], ["iPhone 16 Pro", 1_19_900]],
  Samsung: [["Galaxy A16", 13_999], ["Galaxy A35", 30_999], ["Galaxy M15", 12_999], ["Galaxy S24", 74_999], ["Galaxy Z Flip6", 1_09_999]],
  Vivo: [["Y28", 13_999], ["T3", 19_999], ["V30", 33_999], ["X100", 63_999]],
  OPPO: [["A79", 17_999], ["Reno 12", 32_999], ["F27", 22_999]],
  Realme: [["Narzo 70", 14_999], ["12 Pro", 25_999], ["C65", 9_999]],
  Redmi: [["Note 13", 17_999], ["13C", 8_999], ["Note 13 Pro", 24_999]],
  "Google Pixel": [["8a", 52_999], ["9", 79_999]],
  Motorola: [["G54", 15_999], ["Edge 50", 27_999]],
  Nothing: [["Phone (2a)", 23_999], ["Phone (3)", 44_999]],
  POCO: [["X6", 21_999], ["M6", 9_499]],
  itel: [["A70", 6_799], ["P55", 8_999]],
  Lava: [["Blaze 3", 9_999], ["Agni 3", 20_999]],
};

// ---------------------------------------------------------------------------

function assertSafe() {
  const env = getEnv();
  if (env.APP_ENV === "production") throw new Error("Refusing to seed: APP_ENV is production.");
  const host = new URL(env.DATABASE_URL.replace(/^postgres(ql)?:/, "http:")).hostname;
  if (!["localhost", "127.0.0.1", "::1", "db"].includes(host) && !hasFlag("allow-remote")) {
    throw new Error(`Refusing to seed ${host}: it isn't a local database. Pass --allow-remote if you're sure.`);
  }
}

let imeiSerial = 100_000;
function fakeImei(): string {
  const body = `35209900${String(imeiSerial++).padStart(6, "0")}`;
  return `${body}${luhnCheckDigit(body)}`;
}

async function insertInBatches<T>(rows: T[], insert: (batch: T[]) => Promise<unknown>, size = 1000) {
  for (let i = 0; i < rows.length; i += size) await insert(rows.slice(i, i + size));
}

async function main() {
  assertSafe();
  const customerCount = Number(argValue("customers") ?? 2000);
  if (!Number.isInteger(customerCount) || customerCount < 1 || customerCount > 99_999) {
    throw new Error("--customers must be between 1 and 99,999.");
  }
  const started = Date.now();
  const { db, pool } = openScriptDb();

  console.log("Resetting the database…");
  await db.execute(sql`drop schema if exists pgboss cascade`);
  await db.execute(sql`drop schema if exists drizzle cascade`);
  await db.execute(sql`drop schema if exists public cascade`);
  await db.execute(sql`create schema public`);
  await runMigrations(db, pool);

  const today = todayIST();

  // Reference lists, slabs and users ----------------------------------------
  const lenderRows = await db.insert(lenders).values(SEED_LENDERS.map((name) => ({ name, aliases: SEED_LENDER_ALIASES[name] ?? [] }))).returning();
  const brandRows = await db.insert(brands).values(SEED_BRANDS.map((name) => ({ name, aliases: SEED_BRAND_ALIASES[name] ?? [] }))).returning();
  const slabRows = await db.insert(rewardSlabs).values(DEFAULT_SLABS).returning();

  const devUsers = [
    { name: "Admin (dev)", username: "admin", password: "mobileghar-admin", role: "admin" as const },
    { name: "Staff (dev)", username: "staff", password: "mobileghar-staff", role: "staff" as const },
  ];
  const userIds: Record<string, string> = {};
  for (const u of devUsers) {
    const id = randomUUID();
    userIds[u.username] = id;
    await db.insert(users).values({ id, name: u.name, email: `${u.username}@users.invalid`, username: u.username, displayUsername: u.username, role: u.role });
    await db.insert(accounts).values({ id: randomUUID(), accountId: id, providerId: "credential", userId: id, password: await hashPassword(u.password) });
  }
  const staffId = userIds.staff!;

  // Sample templates (in production the admin registers the approved ones) ---
  const reminderVars = [
    { source: "customer_name" as const, label: "Customer name" },
    { source: "emi_amount" as const, label: "EMI amount" },
    { source: "phone_model" as const, label: "Phone model" },
    { source: "lender" as const, label: "Lender" },
    { source: "due_date" as const, label: "Due date" },
  ];
  const templateRows = await db
    .insert(messageTemplates)
    .values([
      {
        name: "emi_reminder", language: "en", metaName: "emi_reminder", metaLanguageCode: "en", category: "utility", purpose: "emi_reminder",
        body: "Hi {{1}}, this is a reminder from Mobile Ghar that the EMI of ₹{{2}} for your {{3}} with {{4}} is due on {{5}}. Thank you.",
        variables: reminderVars,
      },
      {
        name: "emi_reminder", language: "hi", metaName: "emi_reminder", metaLanguageCode: "hi", category: "utility", purpose: "emi_reminder",
        body: "नमस्ते {{1}}, मोबाइल घर की ओर से याद दिला रहे हैं कि आपके {{3}} की ₹{{2}} की EMI ({{4}}) {{5}} को देय है। धन्यवाद।",
        variables: reminderVars,
      },
      {
        name: "emi_reminder", language: "bn", metaName: "emi_reminder", metaLanguageCode: "bn", category: "utility", purpose: "emi_reminder",
        body: "নমস্কার {{1}}, মোবাইল ঘর থেকে মনে করিয়ে দিচ্ছি যে আপনার {{3}}-এর ₹{{2}} EMI ({{4}}) {{5}} তারিখে দেয়। ধন্যবাদ।",
        variables: reminderVars,
      },
      {
        // Meta has no Assamese, so the Assamese text is its own template approved under bn.
        name: "emi_reminder", language: "as", metaName: "emi_reminder_as", metaLanguageCode: "bn", category: "utility", purpose: "emi_reminder",
        body: "নমস্কাৰ {{1}}, মোবাইল ঘৰৰ পৰা সোঁৱৰাই দিয়া হৈছে যে আপোনাৰ {{3}}ৰ ₹{{2}} EMI ({{4}}) {{5}} তাৰিখে দিবলগীয়া। ধন্যবাদ।",
        variables: reminderVars,
      },
      {
        name: "new_model_offer", language: "en", metaName: "new_model_offer", metaLanguageCode: "en", category: "marketing", purpose: "offer",
        body: "Hi {{1}}, the new {{2}} is now at Mobile Ghar, Ambikapatty. Show this message at the counter for {{3}}. Reply STOP to stop offers.",
        variables: [
          { source: "customer_name", label: "Customer name" },
          { source: "text", label: "New model" },
          { source: "text", label: "Offer" },
        ],
        headerType: "image",
        buttonText: "Watch video",
      },
    ])
    .returning();
  const reminderTemplateByLang = Object.fromEntries(templateRows.filter((t) => t.purpose === "emi_reminder").map((t) => [t.language, t]));

  // Customers ------------------------------------------------------------------
  console.log(`Creating ${customerCount.toLocaleString("en-IN")} customers…`);
  type NewCustomer = typeof customers.$inferInsert;
  const customerValues: NewCustomer[] = [];
  for (let i = 0; i < customerCount; i++) {
    const language = rand() < 0.7 ? "en" : pick(["hi", "bn", "bn", "as"] as const);
    const optedIn = chance(0.25);
    const optedOut = !optedIn && chance(0.02);
    const agreedToReminders = chance(0.85);
    customerValues.push({
      name: `${pick(FIRST_NAMES)} ${pick(SURNAMES)}`,
      mobile: `+919000${String(i).padStart(6, "0")}`,
      altMobile: chance(0.1) ? `+919001${String(i).padStart(6, "0")}` : null,
      address: chance(0.8) ? `House ${between(1, 250)}, ${pick(LOCALITIES)}, Silchar` : null,
      dob: chance(0.3) ? `${between(1965, 2005)}-${String(between(1, 12)).padStart(2, "0")}-${String(between(1, 28)).padStart(2, "0")}` : null,
      language,
      remindersOptIn: agreedToReminders,
      remindersOptInAt: agreedToReminders ? istToUtc(addDays(today, -between(1, 400)), "11:00") : null,
      remindersOptInSource: agreedToReminders ? "Signed at counter" : null,
      offersOptIn: optedIn,
      offersOptInAt: optedIn ? istToUtc(addDays(today, -between(1, 400)), "12:00") : null,
      offersOptInSource: optedIn ? pick(["Signed at counter", "Replied YES on WhatsApp"]) : null,
      optedOutAt: optedOut ? istToUtc(addDays(today, -between(1, 200)), "18:00") : null,
      optOutReason: optedOut ? 'Replied "STOP" on WhatsApp' : null,
      createdBy: staffId,
    });
  }
  const customerIds: number[] = [];
  await insertInBatches(customerValues, async (batch) => {
    const rows = await db.insert(customers).values(batch).returning({ id: customers.id });
    customerIds.push(...rows.map((r) => r.id));
  });

  // Purchases, EMI plans and vouchers -----------------------------------------
  console.log("Creating purchases, EMI plans and vouchers…");
  type NewPurchase = typeof purchases.$inferInsert;
  const purchaseValues: NewPurchase[] = [];
  let billSerial = 1;
  for (const customerId of customerIds) {
    const n = rand() < 0.7 ? 1 : rand() < 0.75 ? 2 : 3;
    const dates = Array.from({ length: n }, () => addDays(today, -between(0, 3 * 365))).sort();
    for (const purchaseDate of dates) {
      const brand = pick(brandRows);
      const [model, price] = pick(MODELS[brand.name] ?? [["Phone", 12_000]]);
      const finance = chance(0.45) && price >= 8_000;
      const imei1 = fakeImei();
      const fy = purchaseDate.slice(5, 7) >= "04" ? Number(purchaseDate.slice(2, 4)) : Number(purchaseDate.slice(2, 4)) - 1;
      purchaseValues.push({
        customerId,
        billNo: `MG/${fy}-${fy + 1}/${String(billSerial++).padStart(5, "0")}`,
        purchaseDate,
        brandId: brand.id,
        model,
        variant: pick(VARIANTS),
        colour: pick(COLOURS),
        isPhone: true,
        imei1,
        imei2: chance(0.6) ? fakeImei() : null,
        amountPaise: Math.round(price * (0.92 + rand() * 0.08)) * 100,
        paymentType: finance ? "finance" : "cash",
        lenderId: finance ? pick(lenderRows).id : null,
        createdBy: staffId,
      });
    }
  }
  const purchaseRows: Array<{ id: number; customerId: number; billNo: string; purchaseDate: string; amountPaise: number; isPhone: boolean; paymentType: "cash" | "finance"; lenderId: number | null }> = [];
  await insertInBatches(purchaseValues, async (batch) => {
    purchaseRows.push(
      ...(await db
        .insert(purchases)
        .values(batch)
        .returning({ id: purchases.id, customerId: purchases.customerId, billNo: purchases.billNo, purchaseDate: purchases.purchaseDate, amountPaise: purchases.amountPaise, isPhone: purchases.isPhone, paymentType: purchases.paymentType, lenderId: purchases.lenderId })),
    );
  });

  type NewPlan = typeof emiPlans.$inferInsert;
  const planValues: NewPlan[] = [];
  for (const [i, p] of purchaseRows.filter((r) => r.paymentType === "finance").entries()) {
    const tenure = pick([6, 8, 9, 10, 12, 12, 15, 18]);
    const down = Math.round((p.amountPaise * pick([0, 0.1, 0.2])) / 10000) * 10000;
    const emi = Math.ceil((p.amountPaise - down) / tenure / 10000) * 10000;
    // About one finance sale in eight had one or two EMIs paid in advance at
    // the counter. Chosen by position, so the random data stays the same.
    const advance = i % 8 === 3 ? 1 + (Math.floor(i / 8) % 2) : 0;
    const firstDueDate = addMonthsClamped(p.purchaseDate, 1);
    // How many instalments after the advance ones have fallen due, and how many the customer has paid.
    let due = 0;
    while (due < tenure - advance && addMonthsClamped(firstDueDate, due) <= today) due++;
    const behind = chance(0.12) ? between(1, 2) : 0;
    const paidCount = advance + Math.max(0, Math.min(tenure - advance, due - behind));
    const terms = { emiAmountPaise: emi, tenureMonths: tenure, advanceEmis: advance, firstDueDate, paidAmountPaise: paidCount * emi };
    const { nextDueDate, fullyPaid } = derivePlanState(terms);
    planValues.push({
      purchaseId: p.id,
      lenderId: p.lenderId!,
      agreementNo: chance(0.7) ? `LN${between(10_000_000, 99_999_999)}` : null,
      downPaymentPaise: down || null,
      ...terms,
      paidUpdatedAt: istToUtc(addDays(today, -between(0, 40)), "11:00"),
      paidUpdatedBy: staffId,
      nextDueDate,
      status: fullyPaid ? "closed" : "active",
      closedAt: fullyPaid ? istToUtc(today, "09:00") : null,
      closeReason: fullyPaid ? "Fully paid" : null,
    });
  }
  // About one finance sale in ten has no EMI details yet, as after a Tally
  // import (EMIs → Needs details). Chosen by position, not at random, so the
  // rest of the data stays the same.
  const plannedValues = planValues.filter((_, i) => i % 10 !== 9);
  const planRows: Array<{ id: number; purchaseId: number; status: string; nextDueDate: string | null; emiAmountPaise: number }> = [];
  await insertInBatches(plannedValues, async (batch) => {
    planRows.push(
      ...(await db
        .insert(emiPlans)
        .values(batch)
        .returning({ id: emiPlans.id, purchaseId: emiPlans.purchaseId, status: emiPlans.status, nextDueDate: emiPlans.nextDueDate, emiAmountPaise: emiPlans.emiAmountPaise })),
    );
  });

  // VIP cards: some bills came with one, and a later phone used some of them. The later phone's price sets the reward.
  type NewVoucher = typeof vouchers.$inferInsert;
  const voucherValues: NewVoucher[] = [];
  const purchasesByCustomer = new Map<number, typeof purchaseRows>();
  for (const p of purchaseRows) purchasesByCustomer.set(p.customerId, [...(purchasesByCustomer.get(p.customerId) ?? []), p]);
  let cardSerial = 1;
  for (const [, list] of purchasesByCustomer) {
    for (const p of list) {
      if (!chance(0.3)) continue;
      const issuedOn = p.purchaseDate as PlainDate;
      const expiresOn = addMonthsClamped(issuedOn, 6);
      const later = list.find((q) => q.id !== p.id && q.billNo !== p.billNo && q.isPhone && q.purchaseDate >= issuedOn && q.purchaseDate <= expiresOn);
      const slab = later && findSlab(slabRows, later.amountPaise);
      const redeemed = later && slab && chance(0.7);
      voucherValues.push({
        customerId: p.customerId,
        issuePurchaseId: p.id,
        issueBillNo: p.billNo,
        cardNo: `VC${String(cardSerial++).padStart(6, "0")}`,
        amountPaise: redeemed ? slab.rewardPaise : null,
        redeemPricePaise: redeemed ? later.amountPaise : null,
        issuedAt: istToUtc(issuedOn, "13:00"),
        expiresOn,
        status: redeemed ? "redeemed" : expiresOn < today ? "expired" : "active",
        redeemedPurchaseId: redeemed ? later.id : null,
        redeemedAt: redeemed ? istToUtc(later.purchaseDate, "13:30") : null,
        redeemedBy: redeemed ? staffId : null,
        expiredAt: !redeemed && expiresOn < today ? istToUtc(addDays(expiresOn, 1), "00:05") : null,
        issuedBy: staffId,
      });
    }
  }
  await insertInBatches(voucherValues, (batch) => db.insert(vouchers).values(batch));

  // A month's worth of delivered reminders, so the dashboard isn't empty.
  const customerByPurchase = new Map(purchaseRows.map((p) => [p.id, p.customerId]));
  const languageByCustomer = new Map(customerIds.map((id, i) => [id, customerValues[i]!.language!]));
  const mobileByCustomer = new Map(customerIds.map((id, i) => [id, customerValues[i]!.mobile]));
  const monthStart = `${today.slice(0, 8)}01`;
  const messageValues: Array<typeof messages.$inferInsert> = [];
  for (const plan of planRows.filter((p) => p.status === "active").slice(0, Math.min(300, planRows.length))) {
    const customerId = customerByPurchase.get(plan.purchaseId)!;
    const language = languageByCustomer.get(customerId) ?? "en";
    const template = reminderTemplateByLang[language] ?? reminderTemplateByLang.en!;
    const day = addDays(monthStart, between(0, Math.max(0, Number(today.slice(8)) - 1)));
    const sentAt = istToUtc(day, "10:00");
    const status = pick(["delivered", "read", "read", "sent", "failed"] as const);
    messageValues.push({
      customerId,
      templateId: template.id,
      emiPlanId: plan.id,
      category: "utility",
      toMobile: mobileByCustomer.get(customerId)!,
      language: template.language,
      params: { body: ["(sample)", "0", "phone", "lender", day] },
      wamid: `wamid.SEED${plan.id}`,
      status,
      errorCode: status === "failed" ? "131026" : null,
      errorTitle: status === "failed" ? "Message undeliverable" : null,
      estCostPaise: 14,
      sendMode: "live",
      createdAt: sentAt,
      sentAt,
      deliveredAt: status === "delivered" || status === "read" ? new Date(sentAt.getTime() + 60_000) : null,
      readAt: status === "read" ? new Date(sentAt.getTime() + 3_600_000) : null,
      failedAt: status === "failed" ? new Date(sentAt.getTime() + 60_000) : null,
    });
  }
  await insertInBatches(messageValues, (batch) => db.insert(messages).values(batch));

  const seconds = ((Date.now() - started) / 1000).toFixed(1);
  console.log(`
Seeded in ${seconds}s:
  ${customerIds.length.toLocaleString("en-IN")} customers, ${purchaseRows.length.toLocaleString("en-IN")} purchases,
  ${planRows.length.toLocaleString("en-IN")} EMI plans, ${voucherValues.length.toLocaleString("en-IN")} vouchers, ${messageValues.length} sample messages.

Sign in (development only):
  admin / mobileghar-admin   (Admin)
  staff / mobileghar-staff   (Staff)
`);
  await pool.end();
}

main().catch((err) => {
  console.error(err instanceof Error ? err.message : err);
  process.exit(1);
});
