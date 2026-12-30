// Run the original prepared queries against an ephemeral projection under the
// PostgreSQL register lock. Only committed PG records are ever authoritative.
import { DatabaseSync } from "node:sqlite";
import { orders } from "./bajaj-store.mjs";
import { financeOrders } from "./finance-orders.mjs";
import { keys } from "./pending-data.mjs";
import { rules } from "./rules.mjs";
import { execute } from "./desk.mjs";
import { contactFeed } from "./contact-feed.mjs";
export async function processCare(
  rows,
  { op, data, branches, direct },
  now = new Date(),
) {
  const sql = new DatabaseSync(":memory:");
  try {
    sql.exec(
      "CREATE TABLE cases(id TEXT PRIMARY KEY,record TEXT,version INTEGER); CREATE TABLE pending_details(id TEXT PRIMARY KEY,branch TEXT,record TEXT,bill_key TEXT UNIQUE,pair_key TEXT UNIQUE)",
    );
    const before = new Map();
    const loan = sql.prepare("INSERT INTO cases VALUES(?,?,?)");
    const draft = sql.prepare("INSERT INTO pending_details VALUES(?,?,?,?,?)");
    const seen = [new Set(), new Set()];
    for (const { id, kind, branch, record, version } of rows) {
      const raw = JSON.stringify(record);
      before.set(kind + id, raw);
      if (kind === "cases") loan.run(id, raw, version);
      else if (op === "bajaj" || op === "finance") {
        const unique = keys(record).map((v, i) => {
          if (!v || seen[i].has(v)) return null;
          seen[i].add(v);
          return v;
        });
        draft.run(id, branch, raw, ...unique);
      }
    }
    const db = {
      prepare(query) {
        const stmt = sql.prepare(query);
        let args = [];
        return {
          bind(...values) {
            args = values;
            return this;
          },
          all() {
            return { results: stmt.all(...args), success: true };
          },
          run() {
            return { meta: stmt.run(...args), success: true };
          },
          batch() {
            return query.startsWith("SELECT") ? this.all() : this.run();
          },
        };
      },
      batch(list) {
        return list.map((v) => v.batch());
      },
    };
    let reply;
    if (op === "contacts")
      reply = contactFeed(
        sql.prepare("SELECT id,record FROM cases").all(),
        branches.Irongmara,
      );
    else if (op === "bajaj") reply = await orders(db, data);
    else if (op === "finance") reply = await financeOrders(db, data);
    else if (op === "desk") {
      if (data.action === "claim" && !direct) throw Error();
      const policy = rules(
        branches,
        new Set(rows.filter((r) => r.excluded).map((r) => r.id)),
      );
      reply = await execute(db, data, now, policy, direct === true);
    } else throw Error();
    const writes = [];
    for (const kind of ["cases", "pending_details"]) {
      for (const { id, record } of sql
        .prepare("SELECT id,record FROM " + kind)
        .all()) {
        if (before.get(kind + id) !== record)
          writes.push({ kind, id, record, branch: JSON.parse(record).branch });
      }
    }
    return { reply, writes };
  } finally {
    sql.close();
  }
}
