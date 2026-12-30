import {randomUUID} from "node:crypto";
import {expect,it} from "vitest";
import {freshDatabase} from "../support/db";

it("concurrent drafts reserve an IMEI once and a discarded request cannot replay",async()=>{
  const t=await freshDatabase();
  try{
    const run=(id:string)=>t.db.$client.query("INSERT INTO irongmara_drafts(id,author,details) VALUES ($1,$2,$3) ON CONFLICT DO NOTHING RETURNING id",[id,t.admin.id,{imei:"123456789012347"}]);
    const pair=await Promise.all([run(randomUUID()),run(randomUUID())]);
    const saved=pair.flatMap(x=>x.rows);
    expect(saved).toHaveLength(1);
    await t.db.$client.query("UPDATE irongmara_drafts SET discarded=true WHERE id=$1",[saved[0].id]);
    expect((await run(saved[0].id)).rowCount).toBe(0);
    expect((await run(randomUUID())).rowCount).toBe(1);
  }finally{await t.close()}
});
