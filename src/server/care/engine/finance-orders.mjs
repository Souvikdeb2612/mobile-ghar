import { branches, lenders } from "./loan-options.mjs";
import { issues, keys } from "./pending-data.mjs";
const norm = (s) =>
  String(s || "")
    .toLowerCase()
    .replace(/[^\p{L}\p{N}]/gu, "");
const validDate = (s) =>
  /^\d{4}-\d\d-\d\d$/.test(s) &&
  Number.isFinite(Date.parse(s)) &&
  new Date(s).toISOString().slice(0, 10) === s;
const money = (s) => /^\d{1,9}(\.\d{1,2})?$/.test(s);
const sources = {
  "HDB Finance": ["hdbfs.com"],
  "Chola Finance": ["chola.murugappa.com", "samsung-sure.com"],
  "DMI Finance": [
    "dmi.finance",
    "dmifinance.in",
    "dmifinance.info",
    "samsung-sure.com",
  ],
  "Poonawalla Fincorp": ["poonawallafincorp.com"],
  "TBF Finance": ["samsung-sure.com"],
};
function read(v) {
  if (
    !v ||
    typeof v.ref !== "string" ||
    typeof v.name !== "string" ||
    typeof v.model !== "string" ||
    typeof v.phone !== "string" ||
    !lenders.includes(v.bank) ||
    !sources[v.bank] ||
    v.authenticated !== true ||
    v.kind !== "delivery-order" ||
    !/^mobile\s+ghar$/i.test(v.merchant)
  )
    return;
  const domain = String(v.domain).toLowerCase();
  if (
    !sources[v.bank].includes(domain) &&
    !(
      v.bank === "TBF Finance" &&
      v.directIssuerVerified === true &&
      /^(?:[a-z0-9-]+\.)*tbf[a-z0-9-]*\.(?:in|com|co\.in)$/.test(domain)
    )
  )
    return;
  if (
    !Number.isSafeInteger(v.at) ||
    v.at < 1798547141000 ||
    v.at > Date.now() + 300000 ||
    !validDate(v.doDate) ||
    !/^[-A-Za-z0-9_/]{4,90}$/.test(v.ref || "") ||
    !/[0-9]/.test(v.ref)
  )
    return;
  const o = {
    bank: v.bank,
    branch: v.branch || "",
    name: v.name,
    model: v.model,
    phone: v.phone,
    doDate: v.doDate,
    doAt: v.at,
    financeRef: v.bank + ":" + v.ref.toUpperCase(),
  };
  if (
    Object.keys(issues({ ...o, amount: "1" })).length ||
    !norm(o.model) ||
    !norm(o.name) ||
    (o.branch && !branches.includes(o.branch))
  )
    return;
  for (const k of ["amount", "down", "emi", "term"])
    if (v[k] != null && v[k] !== "") {
      const s = String(v[k]);
      if (
        k === "term"
          ? !/^\d+$/.test(s) || +s < 1 || +s > 120
          : !money(s) || (k !== "down" && +s <= 0)
      )
        return;
      o[k] = s;
    }
  if (v.firstDue) {
    if (!validDate(v.firstDue) || v.firstDue < v.doDate) return;
    o.first = v.firstDue.slice(0, 7);
    o.day = String(+v.firstDue.slice(-2));
  }
  return o;
}
export async function financeOrders(db, { mode, orders }) {
  if (
    !["preview", "sync"].includes(mode) ||
    !Array.isArray(orders) ||
    orders.length > 10
  )
    throw Error();
  const stats = {
    review: 0,
    unchanged: 0,
    created: 0,
    updated: 0,
    conflict: 0,
  };
  const latest = new Map();
  for (const v of orders) {
    const o = read(v);
    if (!o) {
      stats.review++;
      continue;
    }
    if (!latest.has(o.financeRef) || latest.get(o.financeRef).doAt < o.doAt)
      latest.set(o.financeRef, o);
  }
  const raw = (await db.prepare("SELECT id,record FROM pending_details").all())
    .results;
  const rows = raw.map((r) => ({ ...JSON.parse(r.record), id: r.id }));
  const done = (await db.prepare("SELECT record FROM cases").all()).results.map(
    (r) => JSON.parse(r.record),
  );
  const writes = [],
    taken = new Set();
  for (const o of latest.values()) {
    const same = (r) =>
      r.financeRef === o.financeRef ||
      r.phone === o.phone ||
      (norm(r.name) === norm(o.name) &&
        (r.bill_date === o.doDate || r.doDate === o.doDate));
    const pool = rows.filter(same),
      r = pool[0];
    if (done.some(same) || pool.length > 1 || (!r && !o.branch)) {
      stats.review++;
      continue;
    }
    if (r) {
      const revision = r.financeRef === o.financeRef;
      if (
        revision &&
        r.doAt >= o.doAt &&
        r.phone === o.phone &&
        r.branch === (o.branch || r.branch)
      ) {
        stats.unchanged++;
        continue;
      }
      if (
        r.consent ||
        r.doId ||
        (r.financeRef && !revision) ||
        r.phone !== o.phone ||
        (r.bank && r.bank !== o.bank) ||
        !branches.includes(r.branch) ||
        (o.branch && r.branch !== o.branch) ||
        norm(r.name) !== norm(o.name) ||
        norm(r.model) !== norm(o.model) ||
        (!revision && r.bill_date !== o.doDate)
      ) {
        stats.review++;
        continue;
      }

      o.branch = r.branch;
    }
    if (taken.has(o.phone)) {
      stats.review++;
      continue;
    }
    taken.add(o.phone);
    const id = r?.id || crypto.randomUUID();
    const x = {
      ...(r || {
        source: "gmail",
        bill_no: "DO-" + o.financeRef,
        bill_date: o.doDate,
      }),
      ...o,
      consent: false,
      mappingVersion: o.financeRef + "-" + o.doAt,
    };
    delete x.id;
    if (
      r &&
      !r.financeRef &&
      !o.amount &&
      !Object.hasOwn(r, "address") &&
      !r.csvImport
    )
      x.amount = "";
    const [bill, pair] = keys(x),
      record = JSON.stringify(x);
    const guard = `NOT EXISTS(SELECT 1 FROM cases WHERE record->>'$.financeRef'=? OR record->>'$.phone'=? OR lower(replace(record->>'$.bill_no',' ',''))=?)
   AND NOT EXISTS(SELECT 1 FROM pending_details WHERE id<>? AND (record->>'$.financeRef'=? OR record->>'$.phone'=? OR (lower(record->>'$.name')=lower(?) AND record->>'$.bill_date'=?)))`;
    const args = [
      o.financeRef,
      o.phone,
      bill,
      id,
      o.financeRef,
      o.phone,
      o.name,
      o.doDate,
    ];
    const stmt = r
      ? db
          .prepare(
            "UPDATE OR IGNORE pending_details SET record=?,pair_key=? WHERE id=? AND record=? AND " +
              guard,
          )
          .bind(record, pair, id, raw.find((t) => t.id === id).record, ...args)
      : db
          .prepare(
            "INSERT OR IGNORE INTO pending_details(id,branch,record,bill_key,pair_key) SELECT ?,?,?,?,? WHERE " +
              guard,
          )
          .bind(id, o.branch, record, bill, pair, ...args);
    writes.push({ stmt, key: r ? "updated" : "created" });
  }
  const result =
    mode === "sync" && writes.length
      ? await db.batch(writes.map((w) => w.stmt))
      : [];
  writes.forEach(
    (w, i) =>
      stats[
        mode === "preview" || result[i].meta.changes === 1 ? w.key : "conflict"
      ]++,
  );
  return stats;
}
