import {auditCommand,stageAudit} from "@/server/tally/audit-run";
import {z} from "zod";
import { readFile } from "node:fs/promises";
import path from "node:path";
import { todayIST } from "@/lib/dates";
import { getDb } from "@/server/db";
import { UserError } from "@/server/errors";
import { storeStock } from "@/server/tally/stock";
import { authenticate, batch, dropBackfill, receive } from "@/server/tally/sync";

const reply = (data: object, status = 200) => Response.json(data, { status, headers: { "Cache-Control": "no-store" } });
const unauthorized = () => reply({ error: "Invalid or revoked key" }, 401);

export async function GET(request: Request) {
  const source = await authenticate(getDb(), request.headers.get("authorization"));
  if (!source) return unauthorized();
  const part = new URL(request.url).searchParams.get("connector");
  if (part !== null) {
    if (part !== "manifest" && part !== "binary") return reply({ error: "Unknown release file" }, 400);
    const folder = path.join(process.cwd(), "connector", "download");
    try {
      const file = part === "manifest" ? await readFile(path.join(folder, "release.json"))
        : await readFile(path.join(folder, "MobileGharSync.exe"));
      return new Response(new Uint8Array(file), { headers: {
        "Cache-Control": "private, no-store",
        "Content-Type": part === "manifest" ? "application/json" : "application/octet-stream",
      } });
    } catch {
      return reply({ error: "Release unavailable" }, 503);
    }
  }
  // The connector reads everything from one date; sales and journals before the sales date are dropped on arrival.
  return reply({ audit:await auditCommand(getDb(),source.id), company: source.company, startDate: source.purchaseStartDate, today: todayIST(), purchaseVouchers: true, journalVouchers: true, stockBalances: true, supplierPosition: true });
}

export async function POST(request: Request) {
  const db = getDb();
  const source = await authenticate(db, request.headers.get("authorization"));
  if (!source) return unauthorized();
  if (request.headers.get("content-type")?.split(";")[0] !== "application/json" || !request.body) {
    return reply({ error: "Expected JSON" }, 415);
  }
  const reader = request.body.getReader();
  const chunks: Uint8Array[] = [];
  let size = 0;
  for (;;) {
    const { value, done } = await reader.read();
    if (done) break;
    size += value.length;
    if (size > 1024 * 1024) {
      await reader.cancel();
      return reply({ error: "Batch too large" }, 413);
    }
    chunks.push(value);
  }
  try {
    const raw=JSON.parse(Buffer.concat(chunks).toString("utf8"));
    if(raw && typeof raw==="object" && "auditId" in raw)return reply(await stageAudit(db,source,raw));
    const { payload, skipped } = dropBackfill(source, raw);
    if (payload && typeof payload === "object" && ("stock" in payload || "stockIssue" in payload)) {
      const result = await storeStock(db, source, payload);
      return result ? reply(result) : unauthorized();
    }
    if(payload && typeof payload==="object" && "supplierPosition" in payload){
      const money=z.number().int().min(-1e14).max(1e14);
      const parsed=z.strictObject({company:z.literal(source.company),asOf:z.literal(todayIST()),
        supplierPosition:z.array(z.strictObject({name:z.string().trim().min(1).max(500),due:money,paid:money.nonnegative().nullable()})).min(1).max(12000)
      }).safeParse(payload);
      if(!parsed.success) return reply({error:"Invalid supplier data"},400);
      const rows=parsed.data.supplierPosition;
      if(new Set(rows.map(r=>r.name.toLowerCase())).size!==rows.length) return reply({error:"Duplicate ledger"},400);
      const saved=await db.$client.query(`INSERT INTO tally_supplier_position(source_id,as_of,balances)
        SELECT id,$3::date,$4::jsonb FROM tally_sources WHERE id=$1 AND token_hash=$2 AND company=$5 FOR UPDATE
        ON CONFLICT(source_id) DO UPDATE SET balances=excluded.balances,as_of=excluded.as_of,synced_at=now()`,
        [source.id,source.tokenHash,parsed.data.asOf,JSON.stringify(rows),source.company]);
      return saved.rowCount?reply({ledgers:rows.length}):unauthorized();
    }
    const input = batch.safeParse(payload);
    if (!input.success) return reply({ error: "Invalid invoice data" }, 400);
    const result = await receive(db, source, input.data);
    if (!result) return unauthorized();
    // The connector checks that every row it sent was counted.
    return reply({ ...result, unchanged: result.unchanged + skipped.unchanged, review: result.review + skipped.review });
  } catch (error) {
    if (error instanceof SyntaxError || error instanceof UserError) return reply({ error: "Invalid sync request" }, 400);
    // Do not emit raw SQL errors with customer values into container logs.
    return reply({ error: "Retry later" }, 503);
  }
}
