/**
 * Lenders and brands (SPEC §3.7): admin can add to both lists, hide old
 * entries, and give each entry other names that imports recognise (SPEC §3.8).
 */
import { asc, eq } from "drizzle-orm";
import { brandKey, cleanAliases, lenderKey } from "@/lib/list-match";
import { assertCan, type Actor } from "../actor";
import { audit } from "../audit";
import type { Db, DbOrTx } from "../db";
import { brands, lenders } from "../db/schema";
import { NotFoundError, UserError } from "../errors";

export type ListKind = "lender" | "brand";
const TABLES = { lender: lenders, brand: brands } as const;

export const SEED_LENDERS = [
  "Bajaj Finance",
  "Chola Finance",
  "DMI Finance",
  "HDB Financial Services",
  "IDFC FIRST Bank",
  "TVS Credit",
];
export const SEED_BRANDS = [
  "Apple",
  "Samsung",
  "Vivo",
  "OPPO",
  "Realme",
  "Redmi",
  "Google Pixel",
  "Motorola",
  "Nothing",
  "POCO",
  "itel",
  "Lava",
];

/**
 * Other names for the default entries, as they appear in the shop's Tally
 * ledgers and item names (docs/decisions.md, 2026-11-08). Migration 0003 gives
 * the same names to databases created before other names existed.
 */
export const SEED_LENDER_ALIASES: Record<string, string[]> = {
  "Bajaj Finance": ["Bajaj Finserv"],
  "Chola Finance": ["Chola", "Chola Mandalam", "Cholamandalam", "Cholamandalam Finance"],
  "HDB Financial Services": ["HDB", "HDB Finance"],
  "TVS Credit": ["TVS Finance", "TVS Credit Services"],
};
export const SEED_BRAND_ALIASES: Record<string, string[]> = {
  Apple: ["iPhone", "I Phone", "iPad"],
  Samsung: ["SM-", "Galaxy"],
  Realme: ["RM", "RMX"],
  "Google Pixel": ["Pixel"],
  Motorola: ["Moto"],
};

/** How names are compared within each list. */
export const LIST_KEY = { lender: lenderKey, brand: brandKey } as const;

export const MAX_ALIASES = 20;

export type ListEntry = { id: number; name: string; active: boolean; aliases: string[] };

export async function listEntries(db: DbOrTx, kind: ListKind, opts: { includeInactive?: boolean } = {}): Promise<ListEntry[]> {
  const table = TABLES[kind];
  const query = db.select({ id: table.id, name: table.name, active: table.active, aliases: table.aliases }).from(table).orderBy(asc(table.name));
  const rows = await query;
  return opts.includeInactive ? rows : rows.filter((r) => r.active);
}

/** The entry that already uses this name, as its name or as another name. */
function nameOwner(rows: Array<{ id: number; name: string; aliases: string[] }>, kind: ListKind, value: string, exceptId?: number) {
  const key = LIST_KEY[kind];
  const k = key(value);
  for (const r of rows) {
    if (r.id === exceptId) continue;
    if (key(r.name) === k) return { entry: r, asName: true };
    if (r.aliases.some((a) => key(a) === k)) return { entry: r, asName: false };
  }
  return null;
}

export async function addEntry(db: Db, actor: Actor, kind: ListKind, rawName: string): Promise<number> {
  assertCan(actor, "manageSettings");
  const name = rawName.replace(/\s+/g, " ").trim();
  if (!name || name.length > 60) throw new UserError("Enter a name of up to 60 characters.", "name");
  const table = TABLES[kind];
  return db.transaction(async (tx) => {
    const rows = await tx.select({ id: table.id, name: table.name, aliases: table.aliases }).from(table).for("update");
    const existing = rows.find((r) => r.name.toLowerCase() === name.toLowerCase());
    if (existing) throw new UserError(`${existing.name} is already in the list.`, "name");
    // "Bajaj Finance Ltd" is the same lender as "Bajaj Finance": imports couldn't tell them apart.
    const owner = nameOwner(rows, kind, name);
    if (owner) {
      throw new UserError(owner.asName ? `"${name}" is the same as ${owner.entry.name}, which is already in the list.` : `"${name}" is already another name for ${owner.entry.name}.`, "name");
    }
    const [row] = await tx.insert(table).values({ name }).returning({ id: table.id });
    await audit(tx, actor, { action: `${kind}.added`, entity: kind, entityId: row!.id, after: { name, active: true } });
    return row!.id;
  });
}

export async function setEntryActive(db: Db, actor: Actor, kind: ListKind, id: number, active: boolean): Promise<void> {
  assertCan(actor, "manageSettings");
  const table = TABLES[kind];
  await db.transaction(async (tx) => {
    const [row] = await tx.select().from(table).where(eq(table.id, id)).for("update");
    if (!row) throw new NotFoundError();
    if (row.active === active) return;
    await tx.update(table).set({ active }).where(eq(table.id, id));
    await audit(tx, actor, {
      action: `${kind}.updated`,
      entity: kind,
      entityId: id,
      before: { name: row.name, active: row.active },
      after: { name: row.name, active },
    });
  });
}

/**
 * Replaces an entry's other names. A name can belong to only one entry, so an
 * import always knows which lender or brand it means.
 */
export async function setEntryAliases(db: Db, actor: Actor, kind: ListKind, id: number, raw: string[]): Promise<void> {
  assertCan(actor, "manageSettings");
  const key = LIST_KEY[kind];
  const aliases = cleanAliases(raw, key);
  if (aliases.length > MAX_ALIASES) throw new UserError(`Keep it to ${MAX_ALIASES} other names or fewer.`, "aliases");
  const tooLong = aliases.find((a) => a.length > 60);
  if (tooLong) throw new UserError(`"${tooLong.slice(0, 30)}…" is too long. Keep each name to 60 characters.`, "aliases");
  const table = TABLES[kind];
  await db.transaction(async (tx) => {
    // Locks the whole list, so two admins can't give one name to two entries.
    const rows = await tx.select({ id: table.id, name: table.name, aliases: table.aliases }).from(table).for("update");
    const row = rows.find((r) => r.id === id);
    if (!row) throw new NotFoundError();
    const next = aliases.filter((a) => key(a) !== key(row.name));
    for (const alias of next) {
      const owner = nameOwner(rows, kind, alias, id);
      if (owner) throw new UserError(`"${alias}" is already ${owner.asName ? "the name of" : "another name for"} ${owner.entry.name}.`, "aliases");
    }
    if (JSON.stringify(next) === JSON.stringify(row.aliases)) return;
    await tx.update(table).set({ aliases: next }).where(eq(table.id, id));
    await audit(tx, actor, {
      action: `${kind}.updated`,
      entity: kind,
      entityId: id,
      before: { name: row.name, aliases: row.aliases },
      after: { name: row.name, aliases: next },
    });
  });
}
