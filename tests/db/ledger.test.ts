import {it,expect} from "vitest";
import {freshDatabase} from "../support/db";
import {ledger} from "@/server/services/ledger";
import {pairCompany,commitStaged} from "@/server/tally/sync";
import {auditCommand,stageAudit} from "@/server/tally/audit-run";
import {tallySources} from "@/server/db/schema";
it("requires a completed scan, checks source and excludes cancellations",async()=>{
 const t=await freshDatabase();
 try{
 await pairCompany(t.db,t.admin,"MOBILE GHAR","2026-04-01");
 const [s]=await t.db.select().from(tallySources);
 const day="2026-04-01";
 await t.db.$client.query("INSERT INTO tally_audit_runs(source_id,first_day,last_day,cursor_day,requested_by) VALUES($1,$2,$2,$2,$3)",[s!.id,day,t.admin.id]);
 const job=await auditCommand(t.db,s!.id);
 const base={company:s!.company,auditId:job.id,first:day,last:day};
 await expect(commitStaged(t.db,t.admin,job.id)).rejects.toThrow();
 const req={...base,kind:"journals",rows:[{guid:"test",date:day,voucherNo:"V1",revision:1,cancelled:true,narration:"",entries:[]}]};
 await stageAudit(t.db,s!,req);
 await stageAudit(t.db,s!,req);
 await stageAudit(t.db,s!,{...base,counts:{sales:0,purchases:0,journals:1,credits:0}});
 await commitStaged(t.db,t.admin,job.id);
 expect((await t.db.$client.query("select result from tally_audit_rows")).rows).toEqual([{result:"Cancelled"}]);
 expect((await ledger(day,day,"","",t.db)).total.sales).toBe(0);
 }finally{await t.close()}
});
