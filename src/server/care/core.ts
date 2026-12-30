import { createHash, randomUUID } from "node:crypto";
import { z } from "zod";
import type { PoolClient } from "pg";
import type { SessionUser } from "../session";
import { getPool } from "../db";
import { reminderDates } from "@/care/reminder-dates.mjs";

export const store = z.enum(["Silchar", "Irongmara"]);
const entry = z.object({
  id: z.string().min(1).max(180),
  record: z.record(z.string(), z.unknown()),
  version: z.number().int().positive().optional(),
  branch: z.string().optional(),
});
const backup = z.object({
  format: z.literal("MG-CARE-1"),
  at: z.iso.datetime(),
  cases: z.array(entry).min(1),
  pending_details: z.array(entry),
  staff: z.array(
    z.object({ email: z.string(), state: z.string(), branch: store }),
  ),
  excluded: z.array(z.string()),
});
export type Scope = { owner: boolean; branch: string; uid: string };
export class CareError extends Error {
  constructor(
    message: string,
    readonly status = 400,
  ) {
    super(message);
  }
}
export async function transaction<T>(fn: (c: PoolClient) => Promise<T>) {
  const c = await getPool().connect();
  try {
    await c.query("BEGIN");
    await c.query("SELECT pg_advisory_xact_lock(hashtext('mg-care-register'))");
    const result = await fn(c);
    await c.query("COMMIT");
    return result;
  } catch (e) {
    await c.query("ROLLBACK");
    throw e;
  } finally {
    c.release();
  }
}
export async function scope(c: PoolClient, u: SessionUser): Promise<Scope> {
  const {
    rows: [user],
  } = await c.query(
    `SELECT u.username,u.role,m.branch,m.grant_id,i.owner_id
    FROM users u LEFT JOIN care_members m ON m.user_id=u.id LEFT JOIN care_import i ON i.id=1
    WHERE u.id=$1 AND u.active`,
    [u.id],
  );
  const owner =
    user?.role === "admin" &&
    user.username === "owner" &&
    (!user.owner_id || user.owner_id === u.id);
  if (owner) return { owner: true, branch: "", uid: u.id };
  if (!user?.branch || user.role !== "staff" || !user.owner_id)
    throw new CareError("Ask the owner to assign your store.", 403);
  return {
    owner: false,
    branch: store.parse(user.branch),
    uid: u.id + ":" + user.grant_id,
  };
}
export function digest(data: string) {
  return createHash("sha256").update(data).digest("hex");
}
export async function restore(c: PoolClient, u: SessionUser, input: unknown) {
  if (!(await scope(c, u)).owner) throw new CareError("Owner only", 403);
  const data = backup.parse(input);
  const hash = digest(JSON.stringify(data));
  const old = await c.query("SELECT digest FROM care_import WHERE id=1");
  if (old.rowCount) {
    if (old.rows[0].digest === hash) return { alreadyImported: true };
    throw new CareError(
      "A migration already exists. No records overwritten.",
      409,
    );
  }
  await c.query(
    "INSERT INTO care_import(id,owner_id,source_at,snapshot,digest) VALUES(1,$1,$2,$3,$4)",
    [u.id, data.at, data, hash],
  );
  for (const kind of ["cases", "pending_details"] as const) {
    for (const row of data[kind]) {
      const r = row.record;
      const branch = z.enum(["Silchar", "Irongmara", "Review"]).parse(r.branch);
      if ((row.branch && branch !== row.branch) || (r.id && r.id !== row.id))
        throw new CareError("Inconsistent source identity");
      if (
        kind === "cases" &&
        (branch === "Review" ||
          !row.version ||
          !r.log ||
          !r.first ||
          r.id !== row.id)
      )
        throw new CareError("Incomplete loan");
      await c.query(
        "INSERT INTO care_register(kind,id,branch,record,version) VALUES($1,$2,$3,$4,$5)",
        [kind, row.id, branch, r, row.version ?? 1],
      );
    }
  }
  const check =
    await c.query(`SELECT count(*)::int AS n FROM care_import i CROSS JOIN LATERAL
    jsonb_each(i.snapshot) AS t(kind,items) CROSS JOIN LATERAL
    jsonb_array_elements(CASE WHEN t.kind IN ('cases','pending_details') THEN items ELSE '[]'::jsonb END) AS x
    JOIN care_register r ON r.kind=t.kind AND r.id=x->>'id' AND r.record=x->'record' AND r.version=coalesce((x->>'version')::int,1)`);
  if (check.rows[0].n !== data.cases.length + data.pending_details.length)
    throw new CareError("Verification failed");
  await refresh(c);
  return {
    verified: check.rows[0].n,
    cases: data.cases.length,
    pending: data.pending_details.length,
    digest: hash,
  };
}
export async function assign(
  c: PoolClient,
  u: SessionUser,
  id: string,
  branch: string,
) {
  if (!(await scope(c, u)).owner) throw new CareError("Owner only", 403);
  if (!branch) {
    await c.query("DELETE FROM care_members WHERE user_id=$1", [id]);
    return;
  }
  const r = await c.query(
    `INSERT INTO care_members(user_id,branch,grant_id)
    SELECT id,$2,$3 FROM users WHERE id=$1 AND role='staff' AND active
    ON CONFLICT(user_id) DO UPDATE SET branch=excluded.branch,grant_id=excluded.grant_id`,
    [id, store.parse(branch), randomUUID()],
  );
  if (!r.rowCount) throw new CareError("Staff account unavailable");
}
export function schedule(row: Record<string, unknown>, today: string) {
  const dates = [];
  const [y, m] = today.split("-").map(Number);
  const [a, b] = String(row.first).split("-").map(Number);
  if (
    !Number.isFinite(Number(a) + Number(b)) ||
    !Number.isInteger(+String(row.term))
  )
    return [];
  for (const n of [-1, 0, 1]) {
    const age = (y! - a!) * 12 + m! - b! + n;
    if (age < 0 || age >= Number(row.term)) continue;
    const month = new Date(Date.UTC(y!, m! - 1 + n, 1))
      .toISOString()
      .slice(0, 7);
    for (const event of reminderDates(month, Number(row.day))) {
      const key = [row.id, month, event.stage].join(":");
      const job = (
        row.jobs as Record<string, { result: string }> | undefined
      )?.[key];
      const log = (
        row.log as Record<string, { status: string; sent: string }> | undefined
      )?.[month];
      const state = job
        ? job.result || "held"
        : row.closed ||
            row.consent !== true ||
            log?.status === "Paid · self-reported" ||
            log?.sent === event.date
          ? "suppressed"
          : "planned";
      dates.push({
        id: row.id,
        month,
        stage: event.stage,
        day: event.date,
        state,
      });
    }
  }
  return dates;
}
export async function refresh(c: PoolClient) {
  const today = new Date(Date.now() + 19800000).toISOString().slice(0, 10);
  const { rows } =
    await c.query(`SELECT r.record,i.snapshot->'excluded' ? r.id AS excluded,
    count(*) FILTER (WHERE r.record->>'closed' IS DISTINCT FROM 'true') OVER(PARTITION BY r.record->>'phone') AS copies
    FROM care_register r JOIN care_import i ON i.id=1 WHERE r.kind='cases'`);
  const events = rows.flatMap((r) =>
    schedule(r.record, today).map((e) => ({
      ...e,
      state:
        e.state === "planned" &&
        (r.excluded ||
          Number(r.copies) !== 1 ||
          !/^\d{10}$/.test(r.record.phone))
          ? "held"
          : e.state,
    })),
  );
  await c.query(
    `INSERT INTO care_schedule(case_id,due_month,stage,run_on,state)
    SELECT id,month,stage,day,state FROM jsonb_to_recordset($1::jsonb) AS e(id text,month text,stage text,day date,state text)
    ON CONFLICT(case_id,due_month,stage) DO UPDATE SET run_on=excluded.run_on,state=excluded.state
    WHERE (care_schedule.run_on,care_schedule.state) IS DISTINCT FROM (excluded.run_on,excluded.state)`,
    [JSON.stringify(events)],
  );
}
