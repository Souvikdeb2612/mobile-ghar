import { timingSafeEqual } from "node:crypto";
import { digest, transaction, refresh } from "@/server/care/core";
import { processCare } from "@/server/care/engine/process.mjs";
export async function POST(req: Request) {
  const auth = req.headers.get("authorization") ?? "";
  if (
    req.headers.has("origin") ||
    !/^Bearer [a-f0-9]{64}$/.test(auth) ||
    !timingSafeEqual(
      Buffer.from(digest(auth.slice(7))),
      Buffer.from(
        "7d425be6b6bcd4d5f00ce6c1ba43bcc88efb4e327ce96460ca57f82affe11b6c",
      ),
    )
  )
    return new Response(null, { status: 403 });
  try {
    const raw = await req.text();
    if (raw.length > 2000000) throw Error();
    const input = JSON.parse(raw);
    const result = await transaction(async (c) => {
      const { rows } = await c.query(
        "SELECT r.kind,r.id,r.branch,r.record,r.version,i.snapshot->'excluded' ? r.id AS excluded FROM care_register r JOIN care_import i ON i.id=1 ORDER BY r.seq",
      );
      if (!rows.length) throw Error();
      const { reply, writes } = await processCare(rows, input);
      for (const w of writes) {
        const saved = await c.query(
          `INSERT INTO care_register(kind,id,branch,record,version) VALUES($1,$2,$3,$4,1)
 ON CONFLICT(kind,id) DO UPDATE SET record=excluded.record,version=care_register.version+1 WHERE care_register.branch=excluded.branch RETURNING id`,
          [w.kind, w.id, w.branch, w.record],
        );
        if (!saved.rowCount) throw Error();
      }
      if (writes.some((w) => w.kind === "cases")) await refresh(c);
      return reply;
    });
    return Response.json(result, { headers: { "Cache-Control": "no-store" } });
  } catch {
    return new Response(null, { status: 409 });
  }
}
