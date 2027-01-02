import {createHash} from "node:crypto";
import {eq} from "drizzle-orm";
import {redirect} from "next/navigation";
import Link from "next/link";
import {getDb,getPool} from "@/server/db";
import {settings} from "@/server/db/schema";
import {requirePermission} from "@/server/session";
import {journalFinanceReport} from "@/server/services/finance-report";
import {reportFilter} from "@/server/services/reports";
import {storeCounts,auditSales,checkBillOrder,monthlyBills,compareOrders,phoneCheck,providers,providerIndex,snapshot} from "@/lib/month-check";
import {formatDateTime} from "@/lib/dates";
const checkpoint="reports.store.counts.";
async function saveCounts(data:FormData){
 "use server";
 const user=await requirePermission("runImports");
 const to=String(data.get("to"));
 const value=storeCounts(String(data.get("counts")));
 if(user.role!=="admin"||user.username!=="owner"||!value||!/^20\d\d-\d\d-\d\d$/.test(to)||!Number.isFinite(Date.parse(to))||new Date(to).toISOString().slice(0,10)!==to)throw Error("Invalid store counts");
 const key=checkpoint+to;
 await getDb().insert(settings).values({key,value,updatedBy:user.id})
 .onConflictDoUpdate({target:settings.key,set:{value,updatedBy:user.id,updatedAt:new Date()}});
 redirect("/reports?view=finance&from="+to.slice(0,7)+"-01&to="+to+"#monthly-bills");
}
export async function LatestStoreCheck(){
 const viewer=await requirePermission("viewReports");
 if(viewer.role!=="admin"||viewer.username!=="owner")return null;
 const {rows:[last]}=await getPool().query("SELECT key,value FROM settings WHERE key LIKE $1 ORDER BY key DESC LIMIT 1",[checkpoint+"%"]);
 if(!last)return null;
 const to=last.key.slice(-10);
 return <Link className="panel block p-4 text-primary" href={"/reports?view=finance&from="+to.slice(0,7)+"-01&to="+to+"#monthly-bills"}>Store records · {to.slice(0,7)}-01 to {to} · {last.value.bills} bills · {last.value.files.reduce((n:number,v:number)=>n+v,0)} finance files · Bajaj {last.value.files[0]} · Compare with Tally →</Link>
}
const prefix="reports.month.check.";
async function upload(data:FormData){
 "use server";
 const user=await requirePermission("runImports");
 const file=data.get("file");
 const parsed=snapshot.safeParse(file instanceof File&&file.size<300000?await file.text().then(text=>JSON.parse(text)).catch(()=>null):null);
 if(!parsed.success)redirect("/reports?view=finance&check=invalid");
 const value=parsed.data;
 await getDb().insert(settings).values({key:prefix+value.month,value,updatedBy:user.id})
 .onConflictDoUpdate({target:settings.key,set:{value,updatedBy:user.id,updatedAt:new Date()}});
 redirect("/reports?view=finance&from="+value.month+"-01&to="+value.asOf+"&check=saved");
}
export async function MonthCheck({to,compact=false,notice}:{to:string;compact?:boolean;notice?:string|string[]}){
 const viewer=await requirePermission("viewReports");
 const month=to.slice(0,7),from=month+"-01";
 const db=getDb();
 const [saved]=await db.select().from(settings).where(eq(settings.key,prefix+month));
 const input=snapshot.safeParse(saved?.value).data;
 const {rows}=await getPool().query<{bill:string;day:string;ledger:string;existing:number;status:string;issue:string|null;linked:boolean;active:boolean}>(`
 SELECT r.bill_no AS bill,r.sale_date::text AS day,coalesce(r.party_ledger,'') ledger,
 CASE WHEN r.status='review' THEN (SELECT count(distinct p.customer_id)::int FROM purchases p
 JOIN customers c ON c.id=p.customer_id
 WHERE p.archived_at IS NULL AND c.archived_at IS NULL AND p.purchase_date=r.sale_date
 AND upper(trim(p.bill_no))=upper(trim(r.bill_no))) ELSE 0 END existing,r.status,r.issue,jsonb_array_length(r.links)>0 AS linked,
 (r.status='review' AND jsonb_array_length(r.links)>0 AND NOT EXISTS (
 SELECT 1 FROM jsonb_array_elements(r.links) AS item
 LEFT JOIN purchases p ON p.id=(item->>'id')::int
 LEFT JOIN customers c ON c.id=p.customer_id
 WHERE p.id IS NULL OR p.archived_at IS NOT NULL OR c.id IS NULL OR c.archived_at IS NOT NULL
 OR p.purchase_date<>r.sale_date OR p.amount_paise<=0 OR upper(trim(p.bill_no))<>upper(trim(r.bill_no)))) AS active
 FROM tally_receipts r JOIN tally_sources s ON s.id=r.source_id
 WHERE s.token_hash IS NOT NULL AND upper(trim(s.company))='MOBILE GHAR' AND r.sale_date BETWEEN $1 AND $2 AND r.status<>'cancelled'
 ORDER BY r.sale_date,r.bill_no`,[from,to]);
 const stats=monthlyBills(rows);
 const {rows:[contact]}=await getPool().query<{last:Date|null}>(`SELECT max(last_sync_at) AS last FROM tally_sources WHERE token_hash IS NOT NULL AND upper(trim(company))='MOBILE GHAR'`);
 const url="/reports?view=finance&from="+from+"&to="+to;
 const comparable=input?.asOf===to;
 const owner=viewer.role==="admin"&&viewer.username==="owner";
 const [entry]=owner?(await db.select().from(settings).where(eq(settings.key,checkpoint+to))):[];
 const store=entry?.value as {bills:number;files:number[]}|undefined;
 const orders=owner?(await getPool().query<{bank:string;ref:string;phone:string;day:string}>(`
 SELECT coalesce(record->>'bank','') bank, coalesce(nullif(record->>'doId',''),record->>'financeRef','') ref,
 coalesce(record->>'phone','') phone,record->>'doDate' as day
 FROM care_register JOIN care_import ON care_import.id=1
 WHERE care_import.owner_id=$3 AND record->>'doDate' BETWEEN $1 AND $2
 AND (record ? 'doId' OR record ? 'financeRef')`,[from,to,viewer.id])).rows:[];
 const refs=owner&&!compact?(await getPool().query<{bill:string;date:string;ref:string;bank:string;day:string;name:string;phone:string;model:string}>(`
 SELECT coalesce(record->>'bill_no','') bill,coalesce(record->>'bill_date','') as date,coalesce(record->>'doDate','') as day,
 coalesce(record->>'name','') as name,coalesce(record->>'phone','') as phone,coalesce(record->>'model','') as model,
 coalesce(nullif(record->>'doId',''),record->>'financeRef','') ref,coalesce(record->>'bank','') bank
 FROM care_register JOIN care_import ON care_import.id=1 WHERE care_import.owner_id=$1
 AND (record ? 'doId' OR record ? 'financeRef' OR record->>'bill_date' BETWEEN $2 AND $3)`,[viewer.id,from,to])).rows:[];
 const evidence=owner&&!compact?auditSales(rows,refs):[];
 const buckets=new Map<string,string[]>();
 for(const row of evidence){
  const list=buckets.get(row.label)??[];
  list.push(row.bill);buckets.set(row.label,list);
 }
 const describe=(bill:string,lender=false)=>{
 const found=rows.filter(r=>r.bill.replace(/\s+/g,"").toUpperCase()===bill);
 if(found.length!==1)return bill;
 const r=found[0]!;
 return bill+" ("+r.day.slice(8)+(r.existing?", active sale on file":"")+")"+(lender?" · "+checkBillOrder(bill,r.day,r.ledger,refs.filter(x=>x.ref)):"");
 };
 const report=await journalFinanceReport(db,reportFilter({from,to}));
 const auto=compareOrders(orders,report.comparison);
 const summary=<><h3 id="monthly-bills" className="font-semibold scroll-mt-20">Monthly sales bills · {from} – {to}</h3>
 <p className="text-sm">MOBILE GHAR · {contact?.last?"Last contact "+formatDateTime(contact.last):"Check sync"}</p>
 {store&&<p className="font-semibold">Store records · {store.bills} bills · {store.files.reduce((n,v)=>n+v,0)} finance files · Tally provisional minus store {stats.total-store.bills}</p>}
 <p><strong>{stats.total} distinct sales bills (provisional)</strong> · {stats.saved} saved · {stats.prior.length} previously linked · {stats.pending.length} customer details incomplete · {stats.lenderPending.length} lender pending · {stats.held} excluded · {stats.duplicates} repeated numbers</p>
 <p className="text-sm">Includes prior active sales under review, missing contacts and unresolved lenders for bill count only. Revenue, customers and reminders are unchanged.</p>
 {!compact&&owner&&<div className="space-y-2 text-sm wrap-anywhere">
 <p className="text-xs">Numbers in parentheses show the bill day. Active sale checks use the bill number and date.</p>
 {stats.lenderPending.length>0&&<p>Lender review · no finance allocation{stats.lenderPending.map(b=><span key={b} className="block">{describe(b,true)}</span>)}</p>}
 {stats.prior.length>0&&<p>Active sale on same date and bill number · included once, changes under review · {stats.prior.join(" · ")}</p>}
 {stats.pending.length>0&&<details><summary className="cursor-pointer">Incomplete customer details · {stats.pending.length} included</summary>{stats.pending.join(" · ")}</details>}
 {Array.from(stats.review,([reason,bills])=><details open key={reason}><summary className="cursor-pointer">{bills.length} excluded · {reason}</summary>{bills.map(b=>describe(b)).join(" · ")}</details>)}
 </div>}
 {owner&&<p className="text-sm wrap-anywhere">{auto.orders?`EMI Care · ${auto.orders} synced DOs · ${auto.candidates} unique lender + phone candidates · ${auto.ambiguous} to verify · ${auto.missing} without matching linked journal`:"No synced DO references for this period. Gmail coverage unverified."}</p>}
 {!store&&input&&comparable&&<p>Owner count {input.bills} on {input.asOf} {comparable&&stats&&<> · Gap {input.bills-stats.total}</>} · {input.mail.reduce((n,v)=>n+v,0)} Gmail references</p>}</>;
 if(compact)return <Link className="panel block p-5 space-y-2" href={url}>{summary}<span className="text-primary">Check finance & journals</span></Link>;
 const counts=providers.map(()=>({total:0,review:0}));
 for(const [name,row] of report.audit){
   const c=counts[providerIndex(name)];if(c){c.total+=row.total;c.review+=row.review.length;}
 }
 const names=[...new Set([...orders.map(o=>o.bank),...report.comparison.flatMap(p=>p.lenders)].filter(Boolean))];
 const label=(s:string)=>providers[providerIndex(s)]??s.trim().toUpperCase();
 const banks=[...new Set(names.map(label))];
 const match=input&&comparable?phoneCheck(input.bajaj.map(x=>x[1]),report.bajajPhones.map(p=>createHash("sha256").update(input.salt+":"+p.slice(-10)).digest("hex"))):null;
 return <section className="panel p-4 space-y-3">{summary}
 {owner&&<form action={saveCounts} className="text-sm"><label>Store check through {to} · Enter bills, then {providers.join(", ")}
 <input id="store-counts" className="block border rounded p-2 w-full" required name="counts" defaultValue={store?[store.bills,...store.files].join(","):""}/></label>
 <input type="hidden" name="to" value={to}/><button className="text-primary p-2">Save comparison only</button></form>}
 {owner&&auto.orders>0&&<div className="space-y-1 text-sm"><strong>Automatic DO check · synced records only</strong>
 {banks.map(b=>{
 const group=orders.filter(o=>label(o.bank)===b);
 if(!group.length)return null;
 const result=compareOrders(group,report.comparison);
 return <p key={b}>{b} · {result.orders} DOs · {result.missing} without a linked phone match</p>
 })}
 <p>Counts use DO and journal dates in this month. Candidate matches require review. Manual snapshots below are separate.</p></div>}
 {owner&&evidence.length>0&&<div id="bill-evidence" className="space-y-2 scroll-mt-20 text-sm wrap-anywhere"><strong>Review against EMI Care · {evidence.length} receipts</strong>
 <p>Same-day suggestions only. No changes to sales, contacts or lender balances. A shared reference requires manual review.</p>
 {Array.from(buckets,([label,items])=><p key={label}><strong>{label} ({items.length})</strong> · {items.join(" · ")}</p>)}</div>}
 <p className="text-sm">Month through selected end date, before filters. Journal counts use journal date. A delivery order does not prove a completed sale.</p>
 {input&&!comparable&&<Link className="text-primary" href={"/reports?view=finance&from="+from+"&to="+input.asOf}>Open matched period through {input.asOf}</Link>}
 <div id="journal-totals" className="overflow-x-auto scroll-mt-20"><table className="text-sm w-full text-right whitespace-nowrap"><thead><tr>{["Provider","Owner files","Gmail refs","Journals","Linked","Review","Owner − linked"].map(t=><th key={t} className="p-2 first:text-left">{t}</th>)}</tr></thead>
 <tbody>{providers.map((name,i)=>{
 const c=counts[i]!, linked=c.total-c.review;
 const target=store?.files[i]??(comparable&&i!==3?input?.expected[i]:null);
 return <tr className="border-t" key={name}><th className="text-left p-2">{name}</th>{[target,comparable&&i!==3?input?.mail[i]:null,c.total,linked,c.review,target!=null?target-linked:null].map((v,j)=><td key={j} className="p-2">{v??"—"}</td>)}</tr>
 })}</tbody></table></div>
 {match&&<p>Bajaj original DOs · {match.matched} unique phone matches to linked journals · {match.shared} multiple matches · {match.missing} without a linked phone match.</p>}
 <p className="text-xs text-muted-foreground">Samsung Chola requires an explicit Samsung label. Unspecified Chola entries may include other channels. Owner files and journal counts are separate measures. DMI and Chola allocations require verification. Phone matches are candidates only. No sales or settlements are added by this comparison.</p>
 {notice==="invalid"&&<p role="alert">Check the reconciliation file.</p>}
 {notice==="saved"&&<p role="status">Monthly comparison saved.</p>}
 <form action={upload} className="flex flex-wrap items-center gap-3"><input type="file" aria-label="Monthly reconciliation JSON" name="file" accept=".json" required/><button className="rounded bg-primary text-primary-foreground p-2">Import monthly comparison</button></form>
 </section>;
}
