import { createHmac } from "node:crypto";
import { and, eq, inArray } from "drizzle-orm";
import { afterAll, afterEach, beforeAll, describe, expect, it } from "vitest";
import { addDays, addMonthsClamped } from "@/lib/dates";
import { customers, emiPlans, emiReminders, messages, messageTemplates, settings } from "@/server/db/schema";
import { resetEnvCache } from "@/server/env";
import { createCustomer, updateCustomer } from "@/server/services/customers";
import { updatePlanTerms } from "@/server/services/emis";
import { createPurchase } from "@/server/services/purchases";
import { SETTING_DEFAULTS } from "@/server/settings";
import type { Sender } from "@/server/whatsapp/client";
import { dispatchMessages } from "@/server/whatsapp/dispatcher";
import { audienceSummary, cancelCampaign, createCampaign } from "@/server/whatsapp/offers";
import { requestManualReminder } from "@/server/whatsapp/queue";
import { scheduleReminders } from "@/server/whatsapp/reminders";
import { GUPSHUP_TEMPLATE_URL, gupshupEvents, gupshupSender } from "@/server/whatsapp/gupshup";
import { processEvents, processWebhook, verifyWebhookSignature, webhookPayloadSchema } from "@/server/whatsapp/webhook";
import { addTemplates, customerInput, freshDatabase, purchaseInput, type TestContext } from "../support/db";

// 10:30 IST on 6 Nov 2026.
const NOW = new Date("2026-11-06T05:00:00Z");
const TODAY = "2026-11-06";

let t: TestContext;
beforeAll(async () => {
  t = await freshDatabase();
  await addTemplates(t.db);
});
afterAll(() => t.close());
afterEach(() => {
  process.env.WHATSAPP_SEND_MODE = "dry-run";
  process.env.WHATSAPP_TEST_ALLOWLIST = "";
  resetEnvCache();
});

async function planDueOn(nextDue: string, customer: Record<string, unknown> = {}) {
  const c = await createCustomer(t.db, t.staff, customerInput(customer));
  const p = await createPurchase(
    t.db,
    t.staff,
    c,
    purchaseInput({ purchaseDate: "2026-06-01", paymentType: "finance", lenderId: t.lenderId, emiAmount: 1_500_00, tenureMonths: 12, firstDueDate: addMonthsClamped(nextDue, -3), paidAmount: 3 * 1_500_00 }),
  );
  const [plan] = await t.db.select().from(emiPlans).where(eq(emiPlans.purchaseId, p));
  expect(plan!.nextDueDate).toBe(nextDue);
  return { customerId: c, planId: plan!.id };
}

async function setDailyLimit(n: number) {
  await t.db
    .insert(settings)
    .values({ key: "messaging", value: { ...SETTING_DEFAULTS.messaging, dailyLimit: n } })
    .onConflictDoUpdate({ target: settings.key, set: { value: { ...SETTING_DEFAULTS.messaging, dailyLimit: n } } });
}

const remindersFor = (planId: number) => t.db.select().from(emiReminders).where(eq(emiReminders.emiPlanId, planId));

describe("automatic EMI reminders", () => {
  it("queues one reminder three days before the due date, from 10:00 IST, only once", async () => {
    const { planId } = await planDueOn(addDays(TODAY, 3));
    expect((await scheduleReminders(t.db, new Date("2026-11-06T04:00:00Z"))).note).toMatch(/waiting/); // 09:30 IST
    expect(await remindersFor(planId)).toHaveLength(0);
    await scheduleReminders(t.db, NOW);
    await scheduleReminders(t.db, NOW);
    const rows = await remindersFor(planId);
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({ kind: "first", instalmentNo: 4, dueDate: addDays(TODAY, 3) });
  });

  it("doesn't remind twice for one due date when advance EMIs renumber the instalments", async () => {
    const { planId } = await planDueOn(addDays(TODAY, 3));
    await scheduleReminders(t.db, NOW);
    expect((await remindersFor(planId)).map((r) => r.instalmentNo)).toEqual([4]);
    // The shop then records 2 EMIs paid in advance: the same due date is now instalment 6.
    const [plan] = await t.db.select().from(emiPlans).where(eq(emiPlans.id, planId));
    const { lenderId, agreementNo, downPaymentPaise, emiAmountPaise, tenureMonths, firstDueDate, paidAmountPaise } = plan!;
    const terms = { lenderId, agreementNo, downPaymentPaise, emiAmountPaise, tenureMonths, firstDueDate, paidAmountPaise, advanceEmis: 2 };
    await updatePlanTerms(t.db, t.staff, planId, terms, { keepPaid: true });
    const [after] = await t.db.select().from(emiPlans).where(eq(emiPlans.id, planId));
    expect(after).toMatchObject({ advanceEmis: 2, paidAmountPaise: 5 * 1_500_00, nextDueDate: addDays(TODAY, 3) });
    await scheduleReminders(t.db, NOW);
    expect(await remindersFor(planId)).toHaveLength(1);
  });

  it("skips customers who opted out", async () => {
    const { planId } = await planDueOn(addDays(TODAY, 3), { optOut: true });
    await scheduleReminders(t.db, NOW);
    expect(await remindersFor(planId)).toHaveLength(0);
  });

  it("starts early when one day has more reminders than the daily limit", async () => {
    await setDailyLimit(2);
    const plans = await Promise.all(Array.from({ length: 5 }, () => planDueOn(addDays(TODAY, 4))));
    await scheduleReminders(t.db, NOW);
    const queued = (await Promise.all(plans.map((p) => remindersFor(p.planId)))).flat();
    expect(queued).toHaveLength(3); // 2 stay for tomorrow, their target day
    await setDailyLimit(250);
  });
});

describe("consent to EMI reminders (SPEC §3.4)", () => {
  const noConsent = { remindersOptIn: false, remindersOptInSource: null };

  it("reminds only customers who agreed, and refuses a manual reminder without consent", async () => {
    const agreed = await planDueOn(addDays(TODAY, 3));
    const notAgreed = await planDueOn(addDays(TODAY, 3), noConsent);
    await scheduleReminders(t.db, NOW);
    expect(await remindersFor(agreed.planId)).toHaveLength(1);
    expect(await remindersFor(notAgreed.planId)).toHaveLength(0);
    await expect(t.db.transaction((tx) => requestManualReminder(tx, t.staff, notAgreed.planId, SETTING_DEFAULTS.messaging))).rejects.toThrow(
      /hasn't agreed to EMI reminders/,
    );
  });

  it("sends no reminder until the customer's name is added", async () => {
    const { customerId, planId } = await planDueOn(addDays(TODAY, 3));
    const dueToday = await planDueOn(TODAY);
    await t.db.update(customers).set({ name: null }).where(inArray(customers.id, [customerId, dueToday.customerId]));
    await scheduleReminders(t.db, NOW);
    expect(await remindersFor(planId)).toHaveLength(0);
    expect(await remindersFor(dueToday.planId)).toHaveLength(0);
    await expect(t.db.transaction((tx) => requestManualReminder(tx, t.staff, planId, SETTING_DEFAULTS.messaging))).rejects.toThrow(/name isn't added yet/);

    const [c] = await t.db.select().from(customers).where(eq(customers.id, customerId));
    await updateCustomer(t.db, t.staff, customerId, customerInput({ name: "Test Added", mobile: c!.mobile }));
    await scheduleReminders(t.db, NOW);
    expect(await remindersFor(planId)).toHaveLength(1);
  });

  it("doesn't send a waiting reminder once the customer withdraws consent", async () => {
    const { customerId, planId } = await planDueOn(addDays(TODAY, 23));
    const id = await t.db.transaction((tx) => requestManualReminder(tx, t.staff, planId, SETTING_DEFAULTS.messaging));
    const [c] = await t.db.select().from(customers).where(eq(customers.id, customerId));
    await updateCustomer(t.db, t.staff, customerId, customerInput({ mobile: c!.mobile, ...noConsent, baselineRemindersOptIn: "1" }));
    await dispatchMessages(t.db, { sender: async () => ({ ok: true, wamid: "never" }), now: () => NOW });
    const [m] = await t.db.select().from(messages).where(eq(messages.id, id));
    expect(m).toMatchObject({ status: "skipped", errorCode: "no_reminder_consent" });
  });

  it("reminds again when the customer agrees again before the due date", async () => {
    const { customerId, planId } = await planDueOn(addDays(TODAY, 3));
    await scheduleReminders(t.db, NOW);
    const [first] = await remindersFor(planId);
    const [c] = await t.db.select().from(customers).where(eq(customers.id, customerId));
    await updateCustomer(t.db, t.staff, customerId, customerInput({ mobile: c!.mobile, ...noConsent, baselineRemindersOptIn: "1" }));
    await dispatchMessages(t.db, { sender: async () => ({ ok: true, wamid: "never" }), now: () => NOW });
    const [skipped] = await t.db.select().from(messages).where(eq(messages.id, first!.messageId!));
    expect(skipped).toMatchObject({ status: "skipped", errorCode: "no_reminder_consent" });

    // Still without consent: the skipped reminder stays, and nothing new is queued.
    await scheduleReminders(t.db, NOW);
    expect((await remindersFor(planId)).map((r) => r.id)).toEqual([first!.id]);

    await updateCustomer(t.db, t.staff, customerId, customerInput({ mobile: c!.mobile, baselineRemindersOptIn: "0" }));
    await scheduleReminders(t.db, NOW);
    const rows = await remindersFor(planId);
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({ kind: "first", dueDate: addDays(TODAY, 3) });
    expect(rows[0]!.messageId).not.toBe(first!.messageId);
    const [fresh] = await t.db.select().from(messages).where(eq(messages.id, rows[0]!.messageId!));
    expect(fresh).toMatchObject({ status: "queued" });
    // The skipped one stays in the message log.
    expect(await t.db.select().from(messages).where(eq(messages.id, first!.messageId!))).toHaveLength(1);
  });

  it("reminds again when an opt-out is lifted before the due date", async () => {
    const { customerId, planId } = await planDueOn(addDays(TODAY, 3));
    await scheduleReminders(t.db, NOW);
    const [first] = await remindersFor(planId);
    await t.db.update(customers).set({ optedOutAt: NOW }).where(eq(customers.id, customerId));
    await dispatchMessages(t.db, { sender: async () => ({ ok: true, wamid: "never" }), now: () => NOW });
    const [skipped] = await t.db.select().from(messages).where(eq(messages.id, first!.messageId!));
    expect(skipped).toMatchObject({ status: "skipped", errorCode: "opted_out" });

    await scheduleReminders(t.db, NOW);
    expect((await remindersFor(planId)).map((r) => r.id)).toEqual([first!.id]);

    await t.db.update(customers).set({ optedOutAt: null }).where(eq(customers.id, customerId));
    await scheduleReminders(t.db, NOW);
    const rows = await remindersFor(planId);
    expect(rows).toHaveLength(1);
    expect(rows[0]!.messageId).not.toBe(first!.messageId);
  });
});

describe("sending", () => {
  it("records a dry run without sending anything", async () => {
    const { planId } = await planDueOn(addDays(TODAY, 20));
    const id = await t.db.transaction((tx) => requestManualReminder(tx, t.staff, planId, SETTING_DEFAULTS.messaging));
    let called = false;
    await dispatchMessages(t.db, { sender: async () => ((called = true), { ok: true, wamid: "x" }), now: () => NOW });
    const [m] = await t.db.select().from(messages).where(eq(messages.id, id));
    expect(called).toBe(false);
    expect(m).toMatchObject({ status: "skipped", errorCode: "dry_run", sendMode: "dry_run" });
  });

  it("in allowlist mode sends only to allow-listed numbers and records the WhatsApp id", async () => {
    const allowed = await planDueOn(addDays(TODAY, 21));
    const other = await planDueOn(addDays(TODAY, 21));
    const [c] = await t.db.select().from(customers).where(eq(customers.id, allowed.customerId));
    process.env.WHATSAPP_SEND_MODE = "allowlist";
    process.env.WHATSAPP_TEST_ALLOWLIST = c!.mobile;
    resetEnvCache();
    const a = await t.db.transaction((tx) => requestManualReminder(tx, t.staff, allowed.planId, SETTING_DEFAULTS.messaging));
    const b = await t.db.transaction((tx) => requestManualReminder(tx, t.staff, other.planId, SETTING_DEFAULTS.messaging));
    const sent: string[] = [];
    const sender: Sender = async (msg) => {
      sent.push(msg.to);
      expect(msg.bodyParams).toHaveLength(5);
      return { ok: true, wamid: `wamid.${sent.length}` };
    };
    await dispatchMessages(t.db, { sender, now: () => NOW });
    expect(sent).toEqual([c!.mobile]);
    const [ma] = await t.db.select().from(messages).where(eq(messages.id, a));
    const [mb] = await t.db.select().from(messages).where(eq(messages.id, b));
    expect(ma).toMatchObject({ status: "sent", wamid: "wamid.1", sendMode: "allowlist" });
    expect(mb).toMatchObject({ status: "skipped", errorCode: "not_allowlisted" });
  });

  it("doesn't send a reminder for an instalment paid in the meantime", async () => {
    const { planId } = await planDueOn(addDays(TODAY, 22));
    const id = await t.db.transaction((tx) => requestManualReminder(tx, t.staff, planId, SETTING_DEFAULTS.messaging));
    await t.db.update(emiPlans).set({ paidAmountPaise: 4 * 1_500_00, nextDueDate: addDays(addMonthsClamped(addDays(TODAY, 22), 1), 0) }).where(eq(emiPlans.id, planId));
    await dispatchMessages(t.db, { sender: async () => ({ ok: true, wamid: "never" }), now: () => NOW });
    const [m] = await t.db.select().from(messages).where(eq(messages.id, id));
    expect(m).toMatchObject({ status: "skipped", errorCode: "already_paid" });
  });
});

describe("through Gupshup", () => {
  it("sends with the template's Gupshup ID, then records Gupshup's delivery report and a STOP reply", async () => {
    await t.db.update(messageTemplates).set({ gupshupTemplateId: "6b9c1f0e-aaaa-4bbb-8ccc-001122334455" }).where(eq(messageTemplates.metaName, "emi_reminder"));
    const { customerId, planId } = await planDueOn(addDays(TODAY, 24));
    const [c] = await t.db.select().from(customers).where(eq(customers.id, customerId));
    process.env.WHATSAPP_SEND_MODE = "allowlist";
    process.env.WHATSAPP_TEST_ALLOWLIST = c!.mobile;
    resetEnvCache();
    const id = await t.db.transaction((tx) => requestManualReminder(tx, t.staff, planId, SETTING_DEFAULTS.messaging));

    const sent: URLSearchParams[] = [];
    const fetchImpl = (async (url: string | URL | Request, init?: RequestInit) => {
      if (String(url) !== GUPSHUP_TEMPLATE_URL) return new Response("", { status: 202 });
      sent.push(new URLSearchParams(String(init?.body)));
      return new Response(JSON.stringify({ status: "submitted", messageId: "gs-0001" }), { status: 202 });
    }) as typeof fetch;
    const cfg = { apiKey: "k", appName: "MobileGhar", source: "+919000011111" };
    await dispatchMessages(t.db, { sender: gupshupSender(cfg, fetchImpl), now: () => NOW });
    expect(sent).toHaveLength(1);
    expect(JSON.parse(sent[0]!.get("template")!)).toMatchObject({ id: "6b9c1f0e-aaaa-4bbb-8ccc-001122334455" });
    expect((await t.db.select().from(messages).where(eq(messages.id, id)))[0]).toMatchObject({ status: "sent", wamid: "gs-0001" });

    const delivered = gupshupEvents({
      app: "MobileGhar",
      timestamp: NOW.getTime() + 60_000,
      version: 2,
      type: "message-event",
      payload: { id: "gBEGkY-whatsapp-id", gsId: "gs-0001", type: "delivered", destination: c!.mobile.slice(1), payload: { ts: NOW.getTime() / 1000 + 60 } },
    });
    expect(await processEvents(t.db, delivered.statuses, delivered.inbound)).toMatchObject({ statuses: 1 });
    expect((await t.db.select().from(messages).where(eq(messages.id, id)))[0]).toMatchObject({ status: "delivered" });

    const stop = gupshupEvents({
      app: "MobileGhar",
      timestamp: NOW.getTime() + 120_000,
      version: 2,
      type: "message",
      payload: { id: "wamid.gupshup-in-1", source: c!.mobile.slice(1), type: "text", payload: { text: "STOP" }, sender: { phone: c!.mobile.slice(1) } },
    });
    expect(await processEvents(t.db, stop.statuses, stop.inbound)).toMatchObject({ inbound: 1, optOuts: 1 });
    expect((await t.db.select().from(customers).where(eq(customers.id, customerId)))[0]!.optedOutAt).not.toBeNull();
  });
});

describe("webhook", () => {
  const secret = "test-app-secret";

  it("verifies Meta's signature", () => {
    const body = Buffer.from("{}");
    const sig = `sha256=${createHmac("sha256", secret).update(body).digest("hex")}`;
    expect(verifyWebhookSignature(body, sig, secret)).toBe(true);
  });

  it("records delivery in order and handles STOP immediately", async () => {
    const { customerId, planId } = await planDueOn(addDays(TODAY, 23));
    const [c] = await t.db.select().from(customers).where(eq(customers.id, customerId));
    const id = await t.db.transaction((tx) => requestManualReminder(tx, t.staff, planId, SETTING_DEFAULTS.messaging));
    await t.db.update(messages).set({ status: "sent", wamid: "wamid.hook1", sentAt: NOW }).where(eq(messages.id, id));
    const queued = await t.db.transaction((tx) => requestManualReminder(tx, t.admin, planId, SETTING_DEFAULTS.messaging).catch(() => null));
    const waId = c!.mobile.slice(1);
    const payload = (statuses: unknown[], msgs: unknown[] = []) =>
      webhookPayloadSchema.parse({ object: "whatsapp_business_account", entry: [{ changes: [{ field: "messages", value: { statuses, messages: msgs } }] }] });

    await processWebhook(t.db, payload([{ id: "wamid.hook1", status: "read", timestamp: "1793000000" }]));
    await processWebhook(t.db, payload([{ id: "wamid.hook1", status: "delivered", timestamp: "1792999990" }]));
    let [m] = await t.db.select().from(messages).where(eq(messages.id, id));
    expect(m!.status).toBe("read");
    expect(m!.deliveredAt).not.toBeNull();

    const stop = { from: waId, id: "wamid.in1", timestamp: "1793000100", type: "text", text: { body: " Stop! " } };
    await processWebhook(t.db, payload([], [stop]));
    await processWebhook(t.db, payload([], [stop])); // Meta retries are ignored
    const [after] = await t.db.select().from(customers).where(eq(customers.id, customerId));
    expect(after!.optedOutAt).not.toBeNull();
    expect(after!.optOutReason).toMatch(/STOP/);
    if (queued) {
      [m] = await t.db.select().from(messages).where(eq(messages.id, queued));
      expect(m!.status).toBe("skipped");
    }
  });
});

describe("offers withdrawn in WhatsApp", () => {
  it("turns offers off when Meta reports the customer stopped marketing messages, and records when", async () => {
    const { customerId, planId } = await planDueOn(addDays(TODAY, 24), { offersOptIn: true, offersOptInSource: "Signed at counter" });
    const id = await t.db.transaction((tx) => requestManualReminder(tx, t.staff, planId, SETTING_DEFAULTS.messaging));
    await t.db.update(messages).set({ status: "sent", wamid: "wamid.stopped", sentAt: NOW }).where(eq(messages.id, id));
    const failed = { id: "wamid.stopped", status: "failed", timestamp: "1793000200", errors: [{ code: 131050, title: "User stopped marketing messages" }] };
    await processWebhook(
      t.db,
      webhookPayloadSchema.parse({ object: "whatsapp_business_account", entry: [{ changes: [{ field: "messages", value: { statuses: [failed], messages: [] } }] }] }),
    );
    const [c] = await t.db.select().from(customers).where(eq(customers.id, customerId));
    expect(c).toMatchObject({ offersOptIn: false, offersOptInSource: null, remindersOptIn: true });
    expect(c!.offersWithdrawnAt).toBeInstanceOf(Date);
  });
});

describe("offers (SPEC §3.4)", () => {
  it("sends only to customers who opted in, and blocks offers over the monthly cap", async () => {
    const yes = await createCustomer(t.db, t.staff, customerInput({ offersOptIn: true, offersOptInSource: "Signed at counter" }));
    await createCustomer(t.db, t.staff, customerInput({ offersOptIn: false }));
    const noName = await createCustomer(t.db, t.staff, customerInput({ offersOptIn: true, offersOptInSource: "Signed at counter" }));
    await t.db.update(customers).set({ name: null }).where(eq(customers.id, noName));
    expect((await audienceSummary(t.db, {}, [])).excluded.noName).toBe(1);
    const input = { name: "Test offer", templateName: "new_model_offer", filters: {}, text: { "2": "Galaxy S26" }, headerMediaUrl: undefined };

    await t.db
      .insert(settings)
      .values({ key: "messaging", value: { ...SETTING_DEFAULTS.messaging, monthlyOfferCapPaise: 0 } })
      .onConflictDoUpdate({ target: settings.key, set: { value: { ...SETTING_DEFAULTS.messaging, monthlyOfferCapPaise: 0 } } });
    await expect(createCampaign(t.db, t.admin, input, NOW)).rejects.toThrow(/over the ₹0 cap/);

    await t.db.update(settings).set({ value: SETTING_DEFAULTS.messaging }).where(eq(settings.key, "messaging"));
    const id = await createCampaign(t.db, t.admin, input, NOW);
    const queued = await t.db.select().from(messages).where(eq(messages.campaignId, id));
    expect(queued.map((m) => m.customerId)).toContain(yes);
    expect(queued.map((m) => m.customerId)).not.toContain(noName);
    expect(queued.every((m) => m.category === "marketing" && m.status === "queued")).toBe(true);
    expect(queued[0]!.params.body).toEqual(["Test Customer", "Galaxy S26"]);

    await expect(createCampaign(t.db, t.staff, input, NOW)).rejects.toThrow(/permission/);
    await cancelCampaign(t.db, t.admin, id);
    const after = await t.db.select().from(messages).where(and(eq(messages.campaignId, id), eq(messages.status, "queued")));
    expect(after).toHaveLength(0);
  });
});

describe("fixes from review", () => {
  it("counts last month's unsent offers toward this month's cap", async () => {
    const { offerSpendThisMonth } = await import("@/server/services/messages");
    const [tmpl] = await t.db.select().from((await import("@/server/db/schema")).messageTemplates).where(eq((await import("@/server/db/schema")).messageTemplates.purpose, "offer"));
    const c = await createCustomer(t.db, t.staff, customerInput({ offersOptIn: true, offersOptInSource: "Signed at counter" }));
    const before = await offerSpendThisMonth(t.db);
    await t.db.insert(messages).values({
      customerId: c,
      templateId: tmpl!.id,
      category: "marketing",
      toMobile: "+919000099999",
      language: "en",
      params: { body: ["x", "y"] },
      estCostPaise: 102,
      createdAt: new Date("2020-01-31T10:00:00Z"),
    });
    expect(await offerSpendThisMonth(t.db)).toBe(before + 102);
  });

  it("doesn't send reminders for a purchase that was archived while they waited", async () => {
    const { setPurchaseArchived } = await import("@/server/services/purchases");
    const { planId } = await planDueOn(addDays(TODAY, 24));
    const id = await t.db.transaction((tx) => requestManualReminder(tx, t.staff, planId, SETTING_DEFAULTS.messaging));
    const [plan] = await t.db.select().from(emiPlans).where(eq(emiPlans.id, planId));
    await setPurchaseArchived(t.db, t.admin, plan!.purchaseId, true);
    const [m] = await t.db.select().from(messages).where(eq(messages.id, id));
    expect(m).toMatchObject({ status: "skipped", errorCode: "archived" });
  });

  it("queues automatic reminders only in the hours after the send time", async () => {
    const { planId } = await planDueOn(addDays(TODAY, 3));
    const late = await scheduleReminders(t.db, new Date("2026-11-06T16:30:00Z")); // 22:00 IST
    expect(late.note).toMatch(/window/);
    expect(await remindersFor(planId)).toHaveLength(0);
  });

  it("releases reminders recorded in dry-run mode when sending goes live", async () => {
    const { releaseTestReminders } = await import("@/server/whatsapp/reminders");
    const { planId } = await planDueOn(addDays(TODAY, 3));
    await scheduleReminders(t.db, NOW);
    await dispatchMessages(t.db, { sender: null, now: () => NOW }); // dry run: recorded, not sent
    expect(await remindersFor(planId)).toHaveLength(1);
    expect(await releaseTestReminders(t.db, "dry_run", TODAY)).toBe(0);
    expect(await releaseTestReminders(t.db, "live", TODAY)).toBeGreaterThanOrEqual(1);
    expect(await remindersFor(planId)).toHaveLength(0);
    await scheduleReminders(t.db, NOW);
    expect(await remindersFor(planId)).toHaveLength(1);
  });

  it("applies a STOP sent before the number became a customer", async () => {
    const mobile = "+919000077777";
    const payload = webhookPayloadSchema.parse({
      object: "whatsapp_business_account",
      entry: [{ changes: [{ field: "messages", value: { messages: [{ from: mobile.slice(1), id: "wamid.early", timestamp: "1793000500", type: "text", text: { body: "stop" } }] } }] }],
    });
    await processWebhook(t.db, payload);
    const id = await createCustomer(t.db, t.staff, customerInput({ mobile }));
    const [c] = await t.db.select().from(customers).where(eq(customers.id, id));
    expect(c!.optedOutAt).not.toBeNull();
    expect(c!.optOutReason).toMatch(/before being added/);
  });

  it("sends to the customer's current number if it changed while the message waited", async () => {
    const { planId, customerId } = await planDueOn(addDays(TODAY, 25));
    const id = await t.db.transaction((tx) => requestManualReminder(tx, t.staff, planId, SETTING_DEFAULTS.messaging));
    const newMobile = "+919000066666";
    await t.db.update(customers).set({ mobile: newMobile }).where(eq(customers.id, customerId));
    process.env.WHATSAPP_SEND_MODE = "allowlist";
    process.env.WHATSAPP_TEST_ALLOWLIST = newMobile;
    resetEnvCache();
    const sent: string[] = [];
    await dispatchMessages(t.db, { sender: async (msg) => (sent.push(msg.to), { ok: true, wamid: "wamid.newnum" }), now: () => NOW });
    expect(sent).toEqual([newMobile]);
    const [m] = await t.db.select().from(messages).where(eq(messages.id, id));
    expect(m!.toMobile).toBe(newMobile);
  });
});
