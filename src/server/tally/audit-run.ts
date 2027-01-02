import {z} from "zod";
import {sql} from "drizzle-orm";
import type {Db} from "../db";
import type {tallySources} from "../db/schema";
import {normaliseCode} from "@/lib/utils";
import {batch} from "./sync";
import {UserError} from "../errors";

type Source=typeof tallySources.$inferSelect;
const kinds=z.enum(["sales","purchases","journals","credits"]);
const request=z.object({company:z.string(),auditId:z.uuid(),first:z.iso.date().optional(),last:z.iso.date().optional(),
 failure:z.string().max(180).optional(),kind:kinds.optional(),rows:z.array(z.record(z.string(),z.unknown())).min(1).max(10).optional(),
 counts:z.record(kinds,z.int().nonnegative()).optional()});
function invalid():never{throw new UserError("Audit mismatch");}
export async function auditCommand(db:Db,id:number){
 const {rows}=await db.$client.query("SELECT id,cursor_day::text AS first,least(last_day,cursor_day+13)::text AS last FROM tally_audit_runs WHERE source_id=$1 AND cursor_day<=last_day",[id]);
 return rows[0];
}
export async function stageAudit(db:Db,source:Source,raw:unknown){
 const v=request.safeParse(raw).data;
 if(!v||v.company!==source.company)invalid();
 return db.transaction(async tx=>{
 const run=(await tx.execute(sql`SELECT r.cursor_day::text AS first,least(r.last_day,r.cursor_day+13)::text AS last
 FROM tally_audit_runs r JOIN tally_sources s ON r.source_id=s.id
 WHERE r.id=${v.auditId} AND s.id=${source.id} AND s.token_hash=${source.tokenHash} AND r.cursor_day<=r.last_day FOR UPDATE OF r,s`)).rows[0];
 if(!run)invalid();
 if(v.failure){
 await tx.execute(sql`UPDATE tally_audit_runs SET issue=${v.failure}, touched=now() WHERE id=${v.auditId}`);
 return {reported:true};
 }
 if(!v.first||!v.last||run.first!==v.first||run.last!==v.last)invalid();
 if(v.kind&&v.rows){
 for(const row of v.rows){
 const {auditLines,effectiveDate,...details}=row;
 const kind=v.kind==="purchases"?"supplierPurchases":v.kind;
 if(kind!=="credits"&&!batch.safeParse({company:source.company,[kind]:[details]}).success)invalid();
 const {date,guid}=details;
 if(typeof guid!=="string"||!guid.trim()||guid.length>128||typeof date!=="string"||!z.iso.date().safeParse(date).success||date<v.first||date>v.last)invalid();
 if(auditLines!==undefined&&!Array.isArray(auditLines))invalid();
 if(effectiveDate!==undefined&&typeof effectiveDate!=="string")invalid();
 const no=normaliseCode(details.billNo??details.voucherNo)??"";
 const inserted=await tx.execute(sql`INSERT INTO tally_audit_rows(run_id,kind,guid,day,number,body)
 VALUES(${v.auditId},${v.kind},${guid},${date},${no},${JSON.stringify(row)}::jsonb)
 ON CONFLICT(run_id,kind,guid) DO UPDATE SET body=excluded.body,number=excluded.number
 WHERE tally_audit_rows.day=excluded.day AND tally_audit_rows.body=excluded.body`);
 if(!inserted.rowCount)invalid();
 }
 return {received:v.rows.length};
 }
 if(!v.counts)invalid();
 const totals=(await tx.execute(sql`SELECT kind,count(*)::int AS n FROM tally_audit_rows WHERE run_id=${v.auditId} AND day BETWEEN ${v.first} AND ${v.last} GROUP BY kind`)).rows;
 for(const k of kinds.options)if((totals.find(t=>t.kind===k)?.n??0)!==v.counts[k])invalid();
 await tx.execute(sql`UPDATE tally_audit_runs SET cursor_day=${v.last}::date+1,touched=now(),issue=NULL WHERE id=${v.auditId}`);
 return {complete:true};
 });
}
