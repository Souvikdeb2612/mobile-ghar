import assert from "node:assert/strict";
import test from "node:test";
import { processCare } from "../src/server/care/engine/process.mjs";
test("claim once, keep reservation across retries and record STOP", async () => {
  const branches = { Silchar: "111", Irongmara: "222" };
  const record = {
    id: "sample",
    branch: "Silchar",
    day: 2,
    first: "2027-01",
    term: 12,
    name: "Test",
    bank: "Demo",
    emi: 10,
    model: "Test Phone",
    phone: "9000000000",
    consent: true,
    log: {},
  };
  const row = {
    id: record.id,
    branch: record.branch,
    kind: "cases",
    record,
    version: 1,
  };
  const now = new Date("2026-12-31T06:00Z");
  const call = (action, extra = {}) =>
    processCare(
      [row],
      {
        op: "desk",
        branches,
        direct: true,
        data: {
          action,
          from: "222",
          approved: ["mobile_ghar_emi_reminder:en_US"],
          ...extra,
        },
      },
      now,
    );
  const [job] = (await call("queue")).reply.checks;
  assert.equal(job.key, "sample:2027-01:final");
  for (const [action, data] of [
    ["claim", job],
    ["finish", { ...job, result: "accepted", messageId: "fake" }],
    [
      "inbound",
      { ...job, body: "STOP", timestamp: now.toISOString(), messageId: "mock" },
    ],
  ]) {
    const { writes } = await call(action, data);
    row.record = JSON.parse(writes[0].record);
    assert.equal((await call("claim", job)).reply.skip, true);
  }
  assert.equal(row.record.consent, false);
});
test("empty authenticated DO batches do not mutate", async () => {
  for (const op of ["bajaj", "finance"])
    assert.deepEqual(
      (
        await processCare([], {
          op,
          data: { mode: "sync", mails: [], orders: [] },
        })
      ).writes,
      [],
    );
});

test("January audits are read-only and available from 18:00 IST", async () => {
  for (const day of ["2027-01-02", "2027-01-05"]) {
    const audit = (time) => processCare([], {
      op: "desk",
      branches: { Silchar: "111", Irongmara: "222" },
      data: { action: "queue", from: "222", body: "report:" + day },
    }, new Date(day + "T" + time + "Z"));
    await assert.rejects(audit("12:29"), /Report unavailable/);
    const { reply, writes } = await audit("12:30");
    assert.equal(reply.day, day);
    assert.deepEqual(writes, []);
    assert.deepEqual(Object.keys(reply.totals), ["Silchar", "Irongmara"]);
  }
});
