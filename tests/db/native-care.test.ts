import { afterAll, beforeAll, it, expect } from "vitest";
import { freshDatabase, type TestContext } from "../support/db";
import { transaction, schedule } from "@/server/care/core";
import { register } from "@/server/care/register";
import type { SessionUser } from "@/server/session";
let t: TestContext, owner: SessionUser, staff: SessionUser;
beforeAll(async () => {
  t = await freshDatabase();
  owner = { id: t.admin.id!, name: "Owner", username: "owner", role: "admin" };
  staff = { id: t.staff.id!, name: "Staff", username: "staff", role: "staff" };
});
afterAll(() => t.close());
const call = (u: SessionUser, path: string, body?: unknown, b = "") =>
  transaction((c) => register(c, u, path, b, body));
const first = {
  id: "test1",
  first: "2027-01",
  term: "12",
  day: 2,
  branch: "Silchar",
  log: {},
  consent: true,
  phone: "9999999999",
  jobs: { "test1:2027-01:first": { result: "accepted" } },
};
const second = {
  ...first,
  id: "test2",
  branch: "Irongmara",
  phone: "9999999998",
};
const data = {
  format: "MG-CARE-1",
  at: new Date().toISOString(),
  staff: [],
  excluded: [],
  cases: [first, second].map((record) => ({
    record,
    id: record.id,
    version: 1,
  })),
  pending_details: [{ id: "d", record: { branch: "Irongmara", name: "Test" } }],
};
it("requires the actual owner, rolls back invalid imports, preserves jobs and isolates branches", async () => {
  await expect(call(owner, "restore", data)).rejects.toThrow();
  await t.db.$client.query("update users set username='owner' where id=$1", [
    owner.id,
  ]);
  await expect(
    call(owner, "restore", {
      ...data,
      pending_details: [{ id: "x", record: { branch: "unassigned" } }],
    }),
  ).rejects.toThrow();
  expect(await call(owner, "restore", data)).toMatchObject({ verified: 3 });
  expect(await call(owner, "restore", data)).toMatchObject({
    alreadyImported: true,
  });
  expect(await call(owner, "ledger")).toMatchObject({
    rows: [{ id: "test2" }, { id: "test1", jobs: first.jobs }],
  });
  await expect(call(staff, "ledger")).rejects.toThrow();
  await call(owner, "team", { id: staff.id, branch: "Silchar" });
  expect(await call(staff, "ledger")).toMatchObject({
    rows: [{ id: "test1", branch: "Silchar" }],
  });
  expect(JSON.stringify(await call(staff, "ledger"))).not.toContain("accepted");
  expect(await call(staff, "pending")).toMatchObject({ rows: [] });
  await expect(
    call(staff, "pending", undefined, "Irongmara"),
  ).rejects.toThrow();
  await expect(
    call(staff, "pending", { action: "complete", id: "d", fields: {} }),
  ).rejects.toThrow();
  await expect(
    call(staff, "team", { id: staff.id, branch: "Irongmara" }),
  ).rejects.toThrow();
  await call(owner, "team", { id: staff.id, branch: "Irongmara" });
  expect(await call(staff, "ledger")).toMatchObject({
    rows: [{ id: "test2" }],
  });
  await call(owner, "team", { id: staff.id, branch: "" });
  await expect(call(staff, "ledger")).rejects.toThrow();
});
it("retains stage receipts at year boundaries and suppresses unconsented loans", () => {
  const v = schedule(first, "2026-12-30").filter((e) => e.month === "2027-01");
  expect(v.map((x) => x.day)).toEqual([
    "2026-12-30",
    "2026-12-31",
    "2027-01-02",
    "2027-01-05",
  ]);
  expect(v[0]?.state).toBe("accepted");
  expect(
    schedule({ ...second, consent: false }, "2026-12-31").every(
      (x) => x.state === "suppressed",
    ),
  ).toBe(true);
});
