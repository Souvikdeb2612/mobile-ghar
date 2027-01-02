import {getPool} from "@/server/db";
import {requirePermission} from "@/server/session";
import {formatPaise} from "@/lib/money";

export async function Exceptions(){
 await requirePermission("viewReports");
 const db=getPool();
 const {rows}=await db.query(`WITH issues AS (
 SELECT source_id,'Sale' kind,bill_no code,sale_date d,issue reason FROM tally_receipts WHERE status='review'
 UNION ALL SELECT source_id,'Journal',voucher_no,voucher_date,issue FROM tally_journals WHERE status='review'
 UNION ALL SELECT source_id,'Purchase',voucher_no,voucher_date,
 CASE WHEN issue NOT LIKE 'Check item names%' THEN issue
 WHEN jsonb_array_length(items)=0 THEN 'No inventory lines'
 ELSE concat_ws(' + ',
 CASE WHEN EXISTS(SELECT FROM jsonb_array_elements(items) e WHERE nullif(trim(e->>'name'),'') IS NULL) THEN 'Missing item name' END,
 CASE WHEN EXISTS(SELECT FROM jsonb_array_elements(items) e WHERE coalesce((e->>'quantity')::numeric,0)<=0) THEN 'Missing or nonpositive quantity' END,
 CASE WHEN EXISTS(SELECT FROM jsonb_array_elements(items) e WHERE e->>'amountPaise' IS NULL) THEN 'Missing item amount' END) END
 FROM tally_supplier_vouchers WHERE status='review')
 SELECT kind,code,d::text AS dt,reason FROM issues i JOIN tally_sources s ON s.id=i.source_id
 WHERE s.token_hash IS NOT NULL AND upper(trim(s.company))='MOBILE GHAR' ORDER BY kind,d,code`);
 const counts=new Map<string,number>();
 for(const r of rows)counts.set(r.kind+" · "+r.reason,(counts.get(r.kind+" · "+r.reason)??0)+1);
 return <section className="panel p-4"><h2>Record checks · {rows.length} held across all dates</h2>
 {Array.from(counts,([k,n])=><p key={k}>Held {n} · {k}</p>)}
 <details><summary>View individual voucher reasons</summary>{rows.map((r,i)=><p key={i}>{r.dt} · {r.kind} · {r.code||"Missing number"} · {r.reason}</p>)}</details></section>
}

export async function Preview({from,to}:{from:string;to:string}){
 await requirePermission("viewReports");
 const {rows}=await getPool().query(`WITH latest AS (
 SELECT r.* FROM tally_audit_runs r JOIN tally_sources s ON s.id=r.source_id WHERE s.token_hash IS NOT NULL AND upper(trim(s.company))='MOBILE GHAR' ORDER BY requested_at DESC LIMIT 1
 ), raw AS (
 SELECT a.*,r.source_id,count(*) over(partition by a.number) copies
 FROM latest r JOIN tally_audit_rows a ON r.id=a.run_id WHERE a.kind='sales' AND a.day<r.cursor_day
 ), posted AS (
 SELECT upper(regexp_replace(p.bill_no,'[[:space:]]','','g')) code, sum(p.amount_paise) amount,min(p.purchase_date) lo,max(p.purchase_date) hi
 FROM purchases p JOIN customers c ON p.customer_id=c.id WHERE p.archived_at IS NULL AND c.archived_at IS NULL GROUP BY 1)
 SELECT a.day::text AS dt,a.number,a.result,round((a.body->>'gross')::numeric*100)::bigint gross,p.amount,
 CASE WHEN a.body->>'cancelled'='true' THEN 'Cancelled' WHEN a.number='' THEN 'Missing number'
 WHEN a.copies>1 THEN 'Duplicate' WHEN EXISTS(SELECT 1 FROM tally_audit_rows cr WHERE cr.run_id=a.run_id AND cr.kind='credits' AND cr.body->>'cancelled'='false' AND upper(regexp_replace(cr.body->>'reference','[[:space:]]','','g'))=a.number) THEN 'Check credit note'
 WHEN coalesce((a.body->>'gross')::numeric,0)<=0 THEN 'Missing or invalid gross'
 WHEN p.code IS NULL THEN 'Missing in app' WHEN p.lo<>a.day OR p.hi<>a.day THEN 'Date mismatch'
 WHEN p.amount<>round((a.body->>'gross')::numeric*100) THEN 'Invoice total mismatch'
 ELSE 'Gross and date agree' END AS state,
 a.body->>'effectiveDate' effective,
 (SELECT sum(CASE WHEN e->>'debit'='true' THEN -1 ELSE 1 END * round((e->>'amount')::numeric*100)) FROM jsonb_array_elements(a.body->'auditLines') e WHERE e->>'ledger' ~* '(CGST|SGST|IGST)') tax,
 (SELECT sum(CASE WHEN e->>'debit'='true' THEN -1 ELSE 1 END * round((e->>'amount')::numeric*100)) FROM jsonb_array_elements(a.body->'auditLines') e WHERE e->>'ledger' ~* 'round(ing)?[ ._-]*off') rounding
 FROM raw a LEFT JOIN posted p ON a.number=p.code WHERE a.day BETWEEN $1 AND $2 ORDER BY a.day,a.number`,[from,to]);
 if(!rows.length)return <p>No original sales in acknowledged scan batches for these dates. Turnover difference unavailable.</p>;
 const valid=rows.filter(x=>["Gross and date agree","Invoice total mismatch","Missing in app"].includes(x.state));
 const sales=valid.reduce((n,x)=>n+Number(x.gross),0),posted=valid.reduce((n,x)=>n+Number(x.amount),0);
 return <section className="panel p-4"><h2>Originals through last acknowledged batch · {rows.length} records</h2>
 <p>Comparable subset {valid.length} · Tally {formatPaise(sales)} · App {formatPaise(posted)} · Difference {formatPaise(sales-posted)}</p>
 <p>Excludes cancelled, duplicate, disputed dates, credit references and unknown amounts. Tax and rounding show ledger lines where present.</p>
 <details><summary>Original voucher comparison</summary>{rows.map((x,i)=><p key={i}>{x.dt} · {x.number} · {x.state} · {x.result} · Effective {x.effective||"—"} · Gross {formatPaise(x.gross==null?null:Number(x.gross))} · App {formatPaise(x.amount==null?null:Number(x.amount))} · GST {formatPaise(x.tax==null?null:Number(x.tax))} · Round {formatPaise(x.rounding==null?null:Number(x.rounding))}</p>)}</details></section>
}
