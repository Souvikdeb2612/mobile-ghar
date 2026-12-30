import { randomUUID } from "node:crypto";
import type { PoolClient } from "pg";
import { z } from "zod";

import type { SessionUser } from "../session";
import { completeRecord, keys, preview } from "@/care/pending-data.mjs";
import {
  CareError,
  store,
  digest,
  assign,
  scope,
  restore,
  refresh,
} from "./core";

const fields = z.record(z.string(), z.unknown());
const loan = z.object({
  id: z.string().max(180),
  op: z.string().max(100),
  branch: store,
  phone: z.string().regex(/^\d{10}$/),
  name: z.string().trim().min(1).max(150),
  model: z.string().trim().min(1).max(150),
  bank: z.string().min(1).max(150),
  lang: z.enum(["English", "বাংলা"]),
  emi: z.coerce.number().positive(),
  term: z.coerce.number().int().min(1).max(120),
  day: z.coerce.number().int().min(1).max(31),
  first: z.string().regex(/^20\d\d-(0[1-9]|1[0-2])$/),
  consent: z.boolean(),
});
function terms(r: Record<string, unknown>) {
  if (r.doId && r.bank === "Bajaj Finance") {
    const d = new Date(String(r.doDate) + "T00:00:00Z");
    if (!Number.isFinite(+d)) throw new CareError("Check delivery date");
    r.first = new Date(
      Date.UTC(
        d.getUTCFullYear(),
        d.getUTCMonth() + (d.getUTCDate() >= 24 ? 2 : 1),
        1,
      ),
    )
      .toISOString()
      .slice(0, 7);
    r.day = "2";
  }
}
export async function register(
  c: PoolClient,
  u: SessionUser,
  action: string,
  branch: string,
  body?: unknown,
) {
  const s = await scope(c, u);
  const deny = () => {
    throw new CareError("Access denied", 403);
  };
  if (!s.owner && branch && branch !== s.branch) return deny();
  const b = s.owner ? branch : s.branch;
  const x = body === undefined ? null : fields.parse(body);
  if (action === "restore" && x && s.owner) return restore(c, u, x);
  if (action === "team" && s.owner) {
    if (x)
      await assign(c, u, z.string().parse(x.id), z.string().parse(x.branch));
    return (
      await c.query(
        `SELECT u.id,u.name,u.username,m.branch FROM users u LEFT JOIN care_members m ON u.id=m.user_id WHERE u.active AND u.role='staff' ORDER BY u.name`,
      )
    ).rows;
  }
  if (action === "status" && !x) {
    const {
      rows: [info],
    } = await c.query(
      "SELECT source_at,digest,imported_at FROM care_import WHERE id=1",
    );
    return {
      owner: s.owner,
      branch: s.branch,
      ready: !!info,
      imported: info?.imported_at,
      source: info?.source_at,
      digest: s.owner ? info?.digest : undefined,
    };
  }
  if (!(await c.query("SELECT 1 FROM care_import WHERE id=1")).rowCount)
    throw new CareError("Complete migration first.", 409);
  if (!x) {
    const kind =
      action === "ledger"
        ? "cases"
        : action === "pending"
          ? "pending_details"
          : "";
    if (!kind) return deny();
    const { rows } = await c.query(
      "SELECT id,record,version FROM care_register WHERE kind=$1 AND ($2='' OR branch=$2) ORDER BY seq DESC",
      [kind, b],
    );
    const data = rows.map(({ id, record: r, version }) => {
      if (!s.owner) {
        delete r.jobs;
        delete r.seen;
        delete r.createdBy;
      }
      if (
        kind === "pending_details" &&
        !r.doId &&
        !r.financeRef &&
        !r.csvImport &&
        r.branch === "Silchar" &&
        !Object.hasOwn(r, "address")
      )
        r.amount = "";
      return kind === "cases" ? { ...r, id, version } : { ...r, id };
    });
    if (kind === "pending_details") {
      const result = await c.query(
        "SELECT count(*)::int AS n FROM care_register WHERE kind='cases' AND record->>'source'='tally' AND ($1='' OR branch=$1)",
        [b],
      );
      return { rows: data, completed: result.rows[0].n };
    }

    return {
      owner: s.owner,
      branch: s.branch,
      uid: s.uid,
      user: u.name,
      rows: data,
    };
  }
  if (
    action === "pending" &&
    s.owner &&
    (x.action === "preview" || x.action === "import")
  ) {
    const csv = z.string().max(2000000).parse(x.csv);
    const rows = preview(
      csv,
      (await c.query("SELECT record FROM care_register")).rows.map(
        (r) => r.record,
      ),
    );
    const stamp = digest(JSON.stringify(rows));
    if (x.action === "preview") return { rows, stamp };
    if (x.stamp !== stamp) throw new CareError("Preview again.", 409);
    let saved = 0;
    for (const r of rows.filter((v) => ["new", "review"].includes(v.status))) {
      const item = { ...r.x, branch: store.parse(r.x.branch), csvImport: true };
      await c.query(
        "INSERT INTO care_register(kind,id,branch,record) VALUES('pending_details',$1,$2,$3)",
        [randomUUID(), item.branch, item],
      );
      saved++;
    }
    return { saved };
  }
  const id = z.string().min(1).max(180).parse(x.id);
  const {
    rows: [prior],
  } = await c.query(
    "SELECT * FROM care_register WHERE kind=$1 AND id=$2 AND ($3='' OR branch=$3) FOR UPDATE",
    [action === "ledger" ? "cases" : "pending_details", id, s.branch],
  );
  let record: Record<string, unknown>;
  if (action === "pending" && prior) {
    if (
      x.action === "store" &&
      s.owner &&
      prior.branch === "Review" &&
      !prior.record.doId
    ) {
      const dest = store.parse(x.branch);
      await c.query(
        "UPDATE care_register SET branch=$1,record=$2 WHERE kind='pending_details' AND id=$3",
        [dest, { ...prior.record, branch: dest }, id],
      );
      return { assigned: true };
    }
    if (
      x.action !== "complete" ||
      prior.branch === "Review" ||
      (b && prior.branch !== b)
    )
      return deny();
    const f = fields.parse(x.fields),
      r = prior.record;
    if (
      (f.entryMapping ?? "") !== (r.mappingVersion ?? "") ||
      (r.doId && f.consent !== true)
    )
      throw new CareError("Check consent and refresh this order.", 409);
    const values = r.doId
      ? {
          ...f,
          bank: r.bank,
          day: "2",
          first: r.first,
          emi: r.emi,
          down: r.down,
          term: r.term,
          amount: r.amount,
        }
      : f;
    record = { ...completeRecord(r, values, s.owner), id, op: randomUUID() };
    terms(record);
  } else if (action === "ledger") {
    if (x.authorId !== s.uid || (!s.owner && x.branch !== s.branch))
      return deny();
    if (prior && prior.record.op === x.op) return true;
    if (prior && (!s.owner || x.version !== prior.version))
      throw new CareError("Refresh this record.", 409);
    if (!prior) z.uuid().parse(id);
    const allowed = [
      "id",
      "op",
      "branch",
      "name",
      "phone",
      "model",
      "bank",
      "lang",
      "emi",
      "term",
      "day",
      "first",
      "consent",
      "amount",
      "down",
      "address",
    ];
    if (s.owner) allowed.push("received", "log", "closed", "notes", "note");
    record = {
      closed: false,
      log: {},
      received: false,
      ...prior?.record,
      ...Object.fromEntries(
        allowed.filter((k) => Object.hasOwn(x, k)).map((k) => [k, x[k]]),
      ),
    };
    if (prior?.record.doId) record.bank = prior.record.bank;
    terms(record);
  } else return deny();
  loan.parse(record);
  record.by = u.name;
  record.updated = new Date().toISOString();
  record.createdBy ??= u.username;
  if (action === "ledger" && prior) {
    await c.query(
      "UPDATE care_register SET branch=$1,record=$2,version=version+1 WHERE kind='cases' AND id=$3",
      [record.branch, record, id],
    );
  } else {
    const [bill, pair] = keys(record);
    const all = (
      await c.query(
        "SELECT record FROM care_register WHERE kind='cases' OR (kind='pending_details' AND id<>$1)",
        [id],
      )
    ).rows;
    if (
      all.some((v) => {
        const [a, p] = keys(v.record);
        return (bill && a === bill) || (pair && p === pair);
      })
    )
      throw new CareError("Duplicate entry. Review the register.", 409);
    await c.query(
      "INSERT INTO care_register(kind,id,branch,record) VALUES('cases',$1,$2,$3)",
      [id, record.branch, record],
    );
    if (action === "pending")
      await c.query(
        "DELETE FROM care_register WHERE kind='pending_details' AND id=$1",
        [id],
      );
  }
  await refresh(c);
  return action === "pending" ? { saved: true } : true;
}
