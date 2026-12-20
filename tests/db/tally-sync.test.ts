import { execFileSync } from "node:child_process";
import { eq } from "drizzle-orm";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { GET, POST } from "@/app/api/tally/sync/route";
import { auditLog, customers, purchases, tallyReceipts, tallySources } from "@/server/db/schema";
import { changeKey, pairCompany } from "@/server/tally/sync";
import { freshDatabase, type TestContext } from "../support/db";
import { fakeImei } from "../support/tally";

let t: TestContext;
let token: string;
const company = "Demo";
const start = "2026-11-01";
const invoice = JSON.parse(execFileSync("python3", ["-c",
  "from test_tally import XML, DAY, tally; import json; print(json.dumps(tally.read_sales(tally.collection(XML.encode()), 'Demo', DAY, DAY)[0]))",
], { cwd: "connector", encoding: "utf8" }));

beforeAll(async () => {
  t = await freshDatabase();
  token = await pairCompany(t.db, t.admin, company, start);
});
afterAll(() => t.close());

function request(key: string, body?: unknown) {
  return new Request("https://example.invalid/api/tally/sync", {
    method: body ? "POST" : "GET", body: JSON.stringify(body),
    headers: { authorization: "Bearer " + key, "content-type": "application/json" },
  });
}
async function send(...sales: unknown[]) {
  const response = await POST(request(token, { company, sales }));
  expect(response.status).toBe(200);
  return response.json();
}

describe("Tally connector", () => {
  it("scopes keys, forbids staff pairing, rejects malformed payloads and never stores raw keys", async () => {
    await expect(pairCompany(t.db, t.staff, "Other", start)).rejects.toThrow();
    await expect(pairCompany(t.db, t.admin, "demo", start)).rejects.toThrow();
    expect((await GET(request("bad"))).status).toBe(401);
    expect(await (await GET(request(token))).json()).toMatchObject({ company, startDate: start });
    expect((await POST(request(token, { company: "Other", sales: [] }))).status).toBe(400);
    expect((await POST(request(token, { company, sales: [{}] }))).status).toBe(400);
    expect((await POST(request(token, { company, sales: [{ ...invoice, date: "2026-10-31" }] }))).status).toBe(400);
    expect(JSON.stringify(await t.db.select().from(tallySources))).not.toContain(token);
    expect(JSON.stringify(await t.db.select().from(auditLog))).not.toContain(token);
  });

  it("imports a real connector payload exactly once, applies corrections, ignores stale replays", async () => {
    const results = await Promise.all([send(invoice), send(invoice)]);
    expect(results.map((r) => r.saved).sort()).toEqual([0, 1]);
    expect(await t.db.select().from(purchases)).toMatchObject([{ billNo: "T/101", amountPaise: 1850000, isPhone: true, imei1: "490154203237518" }]);
    expect(await t.db.select().from(customers)).toMatchObject([{ name: "Test Buyer", offersOptIn: false, remindersOptIn: false }]);
    expect(await send({ ...invoice, revision: 12, gross: 19000 })).toMatchObject({ saved: 1 });
    expect(await send(invoice)).toMatchObject({ unchanged: 1 });
    expect(await t.db.select().from(purchases)).toMatchObject([{ amountPaise: 1900000 }]);
    expect(await send({ ...invoice, revision: 13, cancelled: true, items: [], gross: null })).toMatchObject({ cancelled: 1 });
    expect((await t.db.select().from(purchases))[0]?.archivedAt).toBeTruthy();
  });

  it("rolls back bad multi-item bills, retries corrections and preserves local edits", async () => {
    const first = { ...invoice.items[0], imeis: [fakeImei()] };
    const bad = { ...invoice, guid: "two", billNo: "T/2", ledger: "Bajaj Finance", items: [first, { ...first, imeis: ["123456789012340"] }] };
    expect(await send(bad)).toMatchObject({ review: 1 });
    expect(await t.db.select().from(purchases)).toHaveLength(1);
    const fixed = { ...bad, items: [first, { ...first, imeis: [fakeImei()] }], revision: 12 };
    expect(await send(fixed)).toMatchObject({ saved: 1 });
    const rows = await t.db.select().from(purchases).where(eq(purchases.billNo, "T/2"));
    expect(rows).toHaveLength(2);
    expect(rows[0]?.lenderId).toBe(t.lenderId);
    expect(rows[0]!.amountPaise + rows[1]!.amountPaise).toBe(1850000);
    await t.db.update(purchases).set({ colour: "blue" }).where(eq(purchases.id, rows[0]!.id));
    expect(await send({ ...fixed, revision: 13, cancelled: true })).toMatchObject({ review: 1 });
    expect((await t.db.select().from(tallyReceipts).where(eq(tallyReceipts.guid, "two")))[0]?.issue).toMatch(/edited/);
  });

  it("revokes immediately and preserves company history across re-pairing", async () => {
    const [source] = await t.db.select().from(tallySources);
    await changeKey(t.db, t.admin, source!.id, true);
    expect((await POST(request(token, { company, sales: [] }))).status).toBe(401);
    token = (await changeKey(t.db, t.admin, source!.id, false))!;
    expect(await send(invoice)).toMatchObject({ unchanged: 1 });
  });

  it("retries a buyer-mobile review on the same revision and saves the bill once", async () => {
    const missingMobile = {
      ...invoice,
      guid: "buyer-mobile-retry",
      billNo: "T/103",
      address: "Ship to only",
      items: [{ ...invoice.items[0], imeis: [fakeImei()] }],
    };
    expect(await send(missingMobile)).toMatchObject({ review: 1 });
    const getReceipt = async () => (await t.db.select().from(tallyReceipts)
      .where(eq(tallyReceipts.guid, missingMobile.guid)))[0];
    expect(await getReceipt()).toMatchObject({ issue: "Check buyer mobile in Tally.", links: [] });

    const corrected = { ...missingMobile, address: "Bill to, MOB-9000070002" };
    expect(await send(corrected)).toMatchObject({ saved: 1 });
    expect(await send(corrected)).toMatchObject({ unchanged: 1 });
    expect(await getReceipt()).toMatchObject({ status: "saved", issue: null });
    const rows = await t.db.select().from(purchases).where(eq(purchases.billNo, corrected.billNo));
    expect(rows).toHaveLength(1);

    // A changed payload at the saved revision still requires reconciliation.
    const conflicting = { ...corrected, gross: 19000 };
    expect(await send(conflicting)).toMatchObject({ review: 1 });
    expect(await send(conflicting)).toMatchObject({ review: 1 });
    expect(await getReceipt()).toMatchObject({ issue: "Conflicting versions. Re-save the invoice in Tally." });
    expect((await t.db.select().from(purchases).where(eq(purchases.billNo, corrected.billNo)))[0])
      .toMatchObject({ amountPaise: 1850000 });
  });
});
