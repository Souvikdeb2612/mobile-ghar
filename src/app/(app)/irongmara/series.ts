"use server";

import {getPool} from "@/server/db";
import {requirePermission} from "@/server/session";
import {financialYearStart,isPlainDate} from "@/lib/dates";

export async function seriesStatus(branch:string,date:string){
  await requirePermission("editRecords");
  if(!isPlainDate(date) || (branch!=="Silchar" && branch!=="Irongmara")) return "Check branch and date";
  const prefix=branch==="Silchar"?"MG/SIL/":"MG/IR/";
  const {rows}=await getPool().query<{bill:string|null}>(`
    SELECT (SELECT r.bill_no FROM tally_receipts r
      WHERE r.source_id=s.id AND r.sale_date >= $1::date
        AND r.sale_date < $1::date + interval '1 year'
        AND upper(trim(r.bill_no)) ~ $2
      ORDER BY substring(trim(r.bill_no) from '[0-9]+$')::numeric DESC, r.id DESC LIMIT 1) AS bill
    FROM tally_sources s WHERE s.token_hash IS NOT NULL AND upper(trim(s.company))='MOBILE GHAR'`,
    [financialYearStart(date),"^"+prefix+"[0-9]+$"]);
  if(rows.length!==1) return "Check Tally connection";
  if(rows[0]?.bill) return "Highest synced this FY · "+rows[0].bill;
  return branch==="Silchar"?"No Silchar bills synced this FY":"Planned start · MG/IR/0001 · No bills synced this FY";
}
