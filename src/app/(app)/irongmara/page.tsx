import { randomUUID } from "node:crypto";
import Link from "next/link";
import { redirect } from "next/navigation";
import { getPool } from "@/server/db";
import { requirePermission } from "@/server/session";
import { draftFields, type DraftFields } from "@/lib/irongmara";
import { formatPaise } from "@/lib/money";
import { formatDateTime } from "@/lib/dates";
import {findParty} from "./party";
import {availablePhones,type PhoneOption} from "@/lib/billing-stock";
import Editor from "./editor";
import { todayIST } from "@/lib/dates";
import { Button } from "@/components/ui/button";
import { PageHeader } from "@/components/page";

async function sharedStock(){
  const {rows}=await getPool().query<{id:number;items:PhoneOption[]|null;day:string;issue:string|null}>(`
    SELECT s.id,b.items,b.as_of::text AS day,h.issue FROM tally_sources s
    LEFT JOIN tally_stock b ON b.source_id=s.id
    LEFT JOIN tally_stock_health h ON h.source_id=s.id
    WHERE s.token_hash IS NOT NULL AND upper(trim(s.company))='MOBILE GHAR'`);
  const source=rows.length===1?rows[0]:undefined;
  return {id:source?.id,day:source?.day,issue:!!source?.issue,phones:availablePhones(source?.items??[])};
}

type Draft = {id:string; revision:number; details:DraftFields; saved_at:Date};
const messages = {
  stock:"Stock changed. Please select an available phone again.",
  party:"Check the party again. Shared, alternate or archived numbers need review.",
  saved:"Draft saved. No invoice issued.",
  discarded:"Draft discarded. No stock changes.",
  invalid:"Check the customer, mobile, model, valid 15-digit IMEI, price, discount, HSN and payment. Finance requires a lender.",
  blocked:"Not saved. Check existing sales, duplicate IMEI or a newer draft. Refresh before retrying.",
};

async function save(form:FormData) {
  "use server";
  const user=await requirePermission("editRecords");
  const id=String(form.get("id")), rev=Number(form.get("revision"));
  const discard=form.get("mode")==="discard";
  const fields=draftFields(form);
  if (!/^[a-f0-9]{8}-(?:[a-f0-9]{4}-){3}[a-f0-9]{12}$/.test(id) || !Number.isSafeInteger(rev) || rev<0 || (!discard&&!fields)) redirect("/irongmara?status=invalid");
  if(fields && !discard) {
    const stock=await sharedStock();
    if(!stock.id || String(stock.id)!==form.get("source") || !stock.phones.some(i=>i.name===fields.model))
      redirect("/irongmara?status=stock");
    Object.assign(fields,{stockSourceId:stock.id,stockDate:stock.day});
    const party=await findParty(fields.mobile);
    if(party.kind==="review" || party.kind==="invalid" ||
      form.get("party")!==(party.kind==="existing"?String(party.id):"new") ||
      (party.kind==="existing" && party.name.trim() && party.name.trim()!==fields.name))
      redirect("/irongmara?status=party");
    if(form.get("billingOffers")==="on") Object.assign(fields,{marketing:{agreed:true,actor:user.id,at:new Date().toISOString()}});
    Object.assign(fields,{partyKind:party.kind,customerId:party.kind==="existing"?party.id:null});
  }
  const db=getPool();
  let saved=false;
  try {
    const result=rev===0 && fields && !discard
      ? await db.query(`INSERT INTO irongmara_drafts (id,author,details)
          SELECT $1,$2,$3::jsonb WHERE NOT EXISTS (SELECT 1 FROM purchase_imeis WHERE imei=$4)
          ON CONFLICT DO NOTHING`,[id,user.id,fields,fields.imei])
      : await db.query(`UPDATE irongmara_drafts SET discarded=$4,
          details=CASE WHEN $4 THEN details ELSE $5::jsonb END, saved_at=now(), revision=revision+1
          WHERE id=$1 AND revision=$2 AND (author=$3 OR $6) AND NOT discarded
          AND ($4 OR coalesce(details->>'branch','Irongmara')=($5::jsonb->>'branch'))
          AND ($4 OR NOT EXISTS (SELECT 1 FROM purchase_imeis WHERE imei=$7))`,
          [id,rev,user.id,discard,fields,user.role==="admin",fields?.imei]);
    saved=result.rowCount===1;
  } catch(error) {
    if ((error as {code?:string}).code!=="23505") throw error;
  }
  redirect("/irongmara?status="+(!saved?"blocked":discard?"discarded":"saved"));
}

export default async function Billing({searchParams}:PageProps<"/irongmara">) {
  const user=await requirePermission("editRecords");
  const {edit,status,branch}=await searchParams;
  const {rows}=await getPool().query<Draft>(`SELECT id,revision,details,saved_at FROM irongmara_drafts
    WHERE NOT discarded AND (author=$1 OR $2) ORDER BY saved_at DESC`,[user.id,user.role==="admin"]);
  const visible=rows.filter(r=>!branch||(r.details.branch??"Irongmara")===branch);
  const current=rows.find(r=>r.id===edit);
  const notice=typeof status==="string" && Object.hasOwn(messages,status) ? messages[status as keyof typeof messages] : null;
  return <div className="space-y-5">
    <PageHeader title="Sales billing" description="Silchar & Irongmara · Shared Silchar stock · Drafts only"/>
    {notice && <p role="status" className="font-semibold">{notice}</p>}
    {edit&&!current ? <Link href="/irongmara">Draft unavailable. Return to billing</Link> :
    <Editor stock={await sharedStock()} key={current?.id??randomUUID()} id={current?.id??randomUUID()} revision={current?.revision??0} initial={current?.details} today={todayIST()} save={save}/>}
    <section className="panel divide-y p-5"><h2 className="pb-3 font-semibold">Open drafts · {visible.length}</h2><nav className="flex gap-4 py-3"><Link href="/irongmara">All</Link><Link href="/irongmara?branch=Silchar">Silchar</Link><Link href="/irongmara?branch=Irongmara">Irongmara</Link></nav>
      {visible.map(r=><div key={r.id} className="flex flex-wrap items-center justify-between gap-3 py-3 text-sm">
        <div><strong>{r.details.branch??"Irongmara"} · {r.details.name} · {formatPaise(r.details.amount-r.details.discount)}</strong><p>{r.details.model} · IMEI ending {r.details.imei.slice(-4)}</p>
        <p>{r.details.payment} {r.details.lender} · {formatDateTime(r.saved_at)}</p></div>
        <Link className="font-semibold text-primary" href={"/irongmara?edit="+r.id}>Edit</Link>
        <details><summary className="cursor-pointer">Discard</summary><form action={save}>
          <input type="hidden" name="id" value={r.id}/><input type="hidden" name="revision" value={r.revision}/>
          <Button type="submit" name="mode" value="discard">Confirm discard</Button></form></details>
      </div>)}
    </section>
  </div>;
}
