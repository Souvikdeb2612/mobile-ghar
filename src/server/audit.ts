/**
 * The activity log. Every write that matters adds a row in the same
 * transaction (CLAUDE.md): who, what, when, and before and after values.
 */
import { auditLog } from "./db/schema";
import type { DbOrTx } from "./db";
import type { Actor } from "./actor";

export type AuditEntry = {
  action: string;
  entity: string;
  entityId: string | number;
  customerId?: number | null;
  before?: Record<string, unknown> | null;
  after?: Record<string, unknown> | null;
};

export async function audit(tx: DbOrTx, actor: Actor, entry: AuditEntry): Promise<void> {
  await auditMany(tx, actor, [entry]);
}

export async function auditMany(tx: DbOrTx, actor: Actor, entries: AuditEntry[]): Promise<void> {
  if (entries.length === 0) return;
  for (let i = 0; i < entries.length; i += 1000) {
    await tx.insert(auditLog).values(
      entries.slice(i, i + 1000).map((e) => ({
        actorId: actor.id,
        action: e.action,
        entity: e.entity,
        entityId: String(e.entityId),
        customerId: e.customerId ?? null,
        before: e.before ?? null,
        after: e.after ?? null,
      })),
    );
  }
}

const IGNORED = new Set(["createdAt", "updatedAt"]);

function normalise(value: unknown): unknown {
  if (value instanceof Date) return value.toISOString();
  if (value === undefined) return null;
  return value;
}

/** Picks fields for the log, turning dates into ISO strings. */
export function snapshot<T extends Record<string, unknown>>(row: T, keys?: Array<keyof T>): Record<string, unknown> {
  const out: Record<string, unknown> = {};
  for (const key of keys ?? (Object.keys(row) as Array<keyof T>)) {
    if (IGNORED.has(key as string)) continue;
    out[key as string] = normalise(row[key]);
  }
  return out;
}

/** The fields that changed, with old and new values; null when nothing changed. */
export function diff(
  before: Record<string, unknown>,
  after: Record<string, unknown>,
): { before: Record<string, unknown>; after: Record<string, unknown> } | null {
  const b: Record<string, unknown> = {};
  const a: Record<string, unknown> = {};
  for (const key of Object.keys(after)) {
    if (IGNORED.has(key)) continue;
    const oldValue = normalise(before[key]);
    const newValue = normalise(after[key]);
    if (JSON.stringify(oldValue) !== JSON.stringify(newValue)) {
      b[key] = oldValue;
      a[key] = newValue;
    }
  }
  return Object.keys(a).length === 0 ? null : { before: b, after: a };
}
