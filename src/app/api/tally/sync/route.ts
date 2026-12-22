import { todayIST } from "@/lib/dates";
import { getDb } from "@/server/db";
import { UserError } from "@/server/errors";
import { authenticate, batch, receive } from "@/server/tally/sync";

const reply = (data: object, status = 200) => Response.json(data, { status, headers: { "Cache-Control": "no-store" } });
const unauthorized = () => reply({ error: "Invalid or revoked key" }, 401);

export async function GET(request: Request) {
  const source = await authenticate(getDb(), request.headers.get("authorization"));
  if (!source) return unauthorized();
  return reply({ company: source.company, startDate: source.startDate, today: todayIST(), purchaseVouchers: true, journalVouchers: true });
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
    const input = batch.safeParse(JSON.parse(Buffer.concat(chunks).toString("utf8")));
    if (!input.success) return reply({ error: "Invalid invoice data" }, 400);
    const result = await receive(db, source, input.data);
    return result ? reply(result) : unauthorized();
  } catch (error) {
    if (error instanceof SyntaxError || error instanceof UserError) return reply({ error: "Invalid sync request" }, 400);
    // Do not emit raw SQL errors with customer values into container logs.
    return reply({ error: "Retry later" }, 503);
  }
}
