import { parseOrder, choose } from "./bajaj.mjs";
import { keys, issues } from "./pending-data.mjs";

// Only messages received since onboarding may create new drafts. Backfill is update-only.
const goLive = 1798547141000;
const guard = `NOT EXISTS(SELECT 1 FROM cases WHERE record->>'$.doId'=? OR
 (?<>'' AND record->>'$.dealId'=?) OR (record->>'$.phone'=? AND lower(replace(record->>'$.model',' ',''))=?))
 AND NOT EXISTS(SELECT 1 FROM pending_details WHERE id<>? AND
 (record->>'$.doId'=? OR (?<>'' AND record->>'$.dealId'=?)))`;
export async function orders(db, input) {
  const { mode, mails } = input;
  if (
    !["preview", "backfill", "sync"].includes(mode) ||
    !Array.isArray(mails) ||
    mails.length > 30
  )
    throw Error("Invalid batch");
  const stats = {
    invalid: 0,
    review: 0,
    unchanged: 0,
    phone: 0,
    name: 0,
    near: 0,
    revision: 0,
    created: 0,
    none: 0,
    conflict: 0,
  };
  const unique = new Map();
  for (const mail of mails) {
    const o = parseOrder(mail);
    if (
      !o ||
      o.doAt > Date.now() + 300000 ||
      (mode !== "sync" && o.branch !== "Silchar")
    ) {
      stats.invalid++;
      continue;
    }
    if (!unique.has(o.doId) || unique.get(o.doId).doAt < o.doAt)
      unique.set(o.doId, o);
  }
  const result = await db
    .prepare("SELECT id,record FROM pending_details")
    .all();
  const rows = result.results.map((r) => ({
    ...JSON.parse(r.record),
    id: r.id,
  }));
  const raw = new Map(result.results.map((r) => [r.id, r.record]));
  const writes = [],
    taken = new Set();
  for (const o of unique.values()) {
    const { row, via } = choose(o, rows);
    if (via === "review") {
      stats.review++;
      continue;
    }
    if (!row && (mode !== "sync" || o.doAt < goLive)) {
      stats.none++;
      continue;
    }
    if (row?.doAt >= o.doAt) {
      stats.unchanged++;
      continue;
    }
    if (
      row &&
      (row.consent === true ||
        (row.bank && row.bank !== o.bank) ||
        (via === "revision" && row.phone !== o.phone))
    ) {
      stats.review++;
      continue;
    }
    const id = row?.id || crypto.randomUUID();
    if (taken.has(id)) {
      stats.conflict++;
      continue;
    }
    const x = {
      ...(row || {
        bill_date: o.doDate,
        bill_no: "DO-" + o.doId,
        source: "bajaj",
      }),
      ...o,
      lang: row?.lang || "English",
      day: "2",
      consent: false,
      mappingVersion: "DO-" + o.doAt,
    };
    delete x.id;
    if (row && via !== "revision" && !issues(row).model) x.model = row.model;
    if (
      row &&
      via === "revision" &&
      row.bill_no !== "DO-" + row.doId &&
      !issues(row).model
    )
      x.model = row.model;
    if (Object.keys(issues(x)).length) {
      stats.invalid++;
      continue;
    }
    const [bill, pair] = keys(x);
    const args = [
      o.doId,
      o.dealId,
      o.dealId,
      x.phone,
      pair.slice(11),
      id,
      o.doId,
      o.dealId,
      o.dealId,
    ];
    const record = JSON.stringify(x);
    const statement = row
      ? db
          .prepare(
            "UPDATE OR IGNORE pending_details SET record=?,pair_key=? WHERE id=? AND branch=? AND record=? AND " +
              guard,
          )
          .bind(record, pair, id, o.branch, raw.get(id), ...args)
      : db
          .prepare(
            "INSERT OR IGNORE INTO pending_details(id,branch,record,bill_key,pair_key) SELECT ?,?,?,?,? WHERE " +
              guard,
          )
          .bind(id, o.branch, record, bill, pair, ...args);
    writes.push({ statement, key: row ? via : "created" });
    taken.add(id);
  }
  const results =
    mode === "preview" || !writes.length
      ? []
      : await db.batch(writes.map((w) => w.statement));
  writes.forEach((w, i) => {
    stats[
      mode === "preview" || results[i].meta.changes === 1 ? w.key : "conflict"
    ]++;
  });
  return stats;
}
