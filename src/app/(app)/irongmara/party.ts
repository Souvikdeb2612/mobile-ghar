"use server";

import { requirePermission } from "@/server/session";
import { getPool } from "@/server/db";
import { normaliseMobile } from "@/lib/phone";
import { identifyParty } from "@/lib/irongmara";

export async function findParty(raw:string) {
  await requirePermission("editRecords");
  const mobile=normaliseMobile(raw);
  if(!mobile) return {kind:"invalid" as const};
  const {rows}=await getPool().query(
    "SELECT id,name,mobile,address,archived_at FROM customers WHERE mobile=$1 OR alt_mobile=$1 LIMIT 2",[mobile]);
  return identifyParty(mobile,rows);
}
