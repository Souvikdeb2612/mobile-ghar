import {stockVisible} from "@/lib/stock-category";
import type {StockItem} from "@/server/tally/stock";
import Link from "next/link";
import {getPool} from "@/server/db";
import {requirePermission} from "@/server/session";
import {formatPaise} from "@/lib/money";
import {istMinutesOfDay,todayIST} from "@/lib/dates";
import {saleBranch} from "@/lib/device-ledger";
import {normaliseCode} from "@/lib/utils";

export async function StoreSummary({from,to}:{from:string;to:string}){
 await requirePermission("viewReports");
 const db=getPool();
 const {rows}=await db.query<{bill_no:string;customer_id:number;amount_paise:number;payment_type:string;is_phone:boolean}>(`
 SELECT p.bill_no,p.customer_id,p.amount_paise,p.payment_type,p.is_phone FROM purchases p
 JOIN customers c ON c.id=p.customer_id WHERE p.archived_at IS NULL AND c.archived_at IS NULL
 AND p.purchase_date BETWEEN $1 AND $2`,[from,to]);
 const stock=await db.query<{day:string;items:StockItem[];issue:string|null}>(`SELECT b.as_of::text AS day,b.items,h.issue FROM tally_sources s JOIN tally_stock b ON b.source_id=s.id LEFT JOIN tally_stock_health h ON h.source_id=s.id WHERE s.token_hash IS NOT NULL AND upper(trim(s.company))='MOBILE GHAR'`);
 const latest=stock.rows.length===1?stock.rows[0]:undefined;
 const phones=latest?.items.filter(i=>stockVisible(i,"phones"))??[];
 const units=new Set(phones.map(i=>i.unit.trim().toUpperCase()));
 const expired=to<todayIST()||(to===todayIST()&&istMinutesOfDay()>=1080);
 const {rows:missed}=await db.query<{day:string;n:number}>(`SELECT run_on::text AS day,count(*)::int AS n FROM care_schedule
 WHERE state='planned' AND run_on >= $1::date - 7 AND (run_on<$1::date OR (run_on=$1::date AND $2::int>=1080))
 GROUP BY run_on ORDER BY run_on DESC`,[todayIST(),istMinutesOfDay()]);
 const {rows:jobs}=await db.query<{branch:string;state:string;n:number}>(`
 SELECT r.branch,coalesce(d.status,s.state) AS state,count(*)::int n
 FROM care_schedule s JOIN care_register r ON r.kind='cases' AND r.id=s.case_id
 LEFT JOIN meta_delivery_receipts d ON d.message_hash=sha256(convert_to(
 r.record->'jobs'->(s.case_id||':'||s.due_month||':'||s.stage)->>'id','UTF8'))
 WHERE s.run_on=$1 GROUP BY 1,2 ORDER BY 1,2`,[to]);
 return <section className="panel space-y-3 p-4 my-4 text-sm">
 {missed.map(x=><p role="alert" key={x.day} className="rounded border border-amber-400 bg-amber-50 p-3 text-amber-950">EMI Care · {x.day} · {x.n} reminders still pending at the 6 PM IST cutoff. Check dispatch history before taking action.</p>)}
 <h2 className="font-semibold">Posted sales by bill series · {from} – {to}</h2>
 <p className="font-semibold">Posted phones sold · {rows.filter(r=>r.is_phone).length} pieces · {rows.filter(r=>!r.is_phone).length} other sales lines</p>
 <Link className="block text-primary" href="/stock">Latest phone stock · {latest&&!latest.issue&&units.size<=1?phones.reduce((sum,i)=>sum+i.qty,0)+" "+(phones[0]?.unit||"units")+" on "+latest.day:"Check stock sync"} · Negative balances excluded →</Link>
 <p>Active customer purchases only. Counts use the bill number. Finance uses the recorded payment type. Unassigned series need review.</p>
 <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">{["Silchar","Irongmara","Unassigned"].map(branch=>{
 const group=rows.filter(r=>saleBranch(r.bill_no)===branch);
 const bills=new Set(group.map(r=>normaliseCode(r.bill_no)).filter(Boolean));
 const finance=new Set(group.filter(r=>r.payment_type==="finance").map(r=>normaliseCode(r.bill_no)).filter(Boolean));
 return <section key={branch} className="rounded-md bg-muted p-3"><h3 className="font-semibold">{branch}</h3>
 <p>{bills.size} bills · {new Set(group.map(r=>r.customer_id)).size} customers · {finance.size} finance</p>
 <strong>{formatPaise(group.reduce((n,r)=>n+r.amount_paise,0))}</strong></section>
 })}</div>
 <h3 className="font-semibold">EMI Care · WhatsApp schedule · {to}</h3>
 {["Silchar","Irongmara"].map(branch=>{
 const group=jobs.filter(j=>j.branch===branch);
 return <p key={branch}>{branch} · {group.map(j=>j.n+" "+(j.state==="planned"&&expired?"not dispatched before cutoff":j.state)).join(" · ")||"No scheduled entries"}</p>
 })}
 {jobs.some(j=>["held","unknown","reserved","failed"].includes(j.state)||(j.state==="planned"&&expired))&&<p role="status" className="font-semibold">Review unresolved reminders. Check provider receipts before any action.</p>}
 <p>Accepted means submitted to the provider. Delivery requires a receipt.</p>
 <Link className="font-semibold text-primary" href="/stock/devices">Branch inventory and transfers →</Link>
 </section>;
}