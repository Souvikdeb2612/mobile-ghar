/** Lenders and brands (SPEC §3.7): admin can add to both lists and hide old entries. */
import { asc, eq } from "drizzle-orm";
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
];

export type ListEntry = { id: number; name: string; active: boolean };

export async function listEntries(db: DbOrTx, kind: ListKind, opts: { includeInactive?: boolean } = {}): Promise<ListEntry[]> {
  const table = TABLES[kind];
  const query = db.select({ id: table.id, name: table.name, active: table.active }).from(table).orderBy(asc(table.name));
  const rows = await query;
  return opts.includeInactive ? rows : rows.filter((r) => r.active);
}

export async function addEntry(db: Db, actor: Actor, kind: ListKind, rawName: string): Promise<number> {
  assertCan(actor, "manageSettings");
  const name = rawName.replace(/\s+/g, " ").trim();
  if (!name || name.length > 60) throw new UserError("Enter a name of up to 60 characters.", "name");
  const table = TABLES[kind];
  return db.transaction(async (tx) => {
    const existing = (await tx.select().from(table)).find((r) => r.name.toLowerCase() === name.toLowerCase());
    if (existing) throw new UserError(`${existing.name} is already in the list.`, "name");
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
