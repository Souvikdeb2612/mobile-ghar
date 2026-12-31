import {createHash} from "node:crypto";
import {eq} from "drizzle-orm";
import {redirect} from "next/navigation";
import Link from "next/link";
import {getDb,getPool} from "@/server/db";
import {settings} from "@/server/db/schema";
import {requirePermission} from "@/server/session";
import {journalFinanceReport} from "@/server/services/finance-report";
import {reportFilter} from "@/server/services/reports";
import {phoneCheck,providers,providerIndex,snapshot} from "@/lib/month-check";
import {formatDateTime} from "@/lib/dates";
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
 await requirePermission("viewReports");
 const month=to.slice(0,7),from=month+"-01";
 const db=getDb();
 const [saved]=await db.select().from(settings).where(eq(settings.key,prefix+month));
 const input=snapshot.safeParse(saved?.value).data;
 const {rows:[stats]}=await getPool().query<{saved:number;held:number;duplicates:number;last:Date|null}>(`
 WITH bills AS (SELECT r.source_id,upper(trim(r.bill_no)) AS bill,bool_or(r.status='saved') AS ok,count(*) AS n
 FROM tally_receipts r JOIN tally_sources s ON s.id=r.source_id
 WHERE s.token_hash IS NOT NULL AND upper(trim(s.company))='MOBILE GHAR' AND r.sale_date BETWEEN $1 AND $2 AND r.status<>'cancelled'
 GROUP BY r.source_id,upper(trim(r.bill_no)))
 SELECT count(*) FILTER(WHERE ok AND bill<>'')::int AS saved,
 count(*) FILTER(WHERE NOT ok OR bill='')::int AS held,
 count(*) FILTER(WHERE n>1)::int AS duplicates,
 (SELECT max(last_sync_at) FROM tally_sources WHERE token_hash IS NOT NULL AND upper(trim(company))='MOBILE GHAR') AS last FROM bills`,[from,to]);
 const url="/reports?view=finance&from="+from+"&to="+to;
 const comparable=input?.asOf===to;
 const summary=<><h3 className="font-semibold">Monthly sales bills · {from} – {to}</h3>
 <p className="text-sm">MOBILE GHAR · {stats?.last?"Last contact "+formatDateTime(stats.last):"Check sync"}</p>
 <p><strong>{stats?.saved} distinct synced bills</strong> · {stats?.held} held numbers · {stats?.duplicates} repeated numbers</p>
 {input&&<p>Owner count {input.bills} on {input.asOf} {comparable&&stats&&<> · Gap {input.bills-stats.saved}</>} · {input.mail.reduce((n,v)=>n+v,0)} Gmail references</p>}</>;
 if(compact)return <Link className="panel block p-5 space-y-2" href={url}>{summary}<span className="text-primary">Check finance & journals</span></Link>;
 const report=await journalFinanceReport(db,reportFilter({from,to}));
 const counts=providers.map(()=>({total:0,review:0}));
 for(const [name,row] of report.audit){
   const c=counts[providerIndex(name)];if(c){c.total+=row.total;c.review+=row.review.length;}
 }
 const match=input&&comparable?phoneCheck(input.bajaj.map(x=>x[1]),report.bajajPhones.map(p=>createHash("sha256").update(input.salt+":"+p.slice(-10)).digest("hex"))):null;
 return <section className="panel p-4 space-y-3">{summary}
 <p className="text-sm">Month through selected end date, before filters. Journal counts use journal date. A delivery order does not prove a completed sale.</p>
 {input&&!comparable&&<Link className="text-primary" href={"/reports?view=finance&from="+from+"&to="+input.asOf}>Open matched period through {input.asOf}</Link>}
 <div className="overflow-x-auto"><table className="text-sm w-full text-right whitespace-nowrap"><thead><tr>{["Provider","Owner files","Gmail refs","Journals","Linked","Review","Owner − linked"].map(t=><th key={t} className="p-2 first:text-left">{t}</th>)}</tr></thead>
 <tbody>{providers.map((name,i)=>{
 const c=counts[i]!, linked=c.total-c.review;
 return <tr className="border-t" key={name}><th className="text-left p-2">{name}</th>{[comparable?input?.expected[i]:null,comparable?input?.mail[i]:null,c.total,linked,c.review,comparable&&input?input.expected[i]!-linked:null].map((v,j)=><td key={j} className="p-2">{v??"—"}</td>)}</tr>
 })}</tbody></table></div>
 {match&&<p>Bajaj original DOs · {match.matched} unique phone matches to linked journals · {match.shared} multiple matches · {match.missing} without a linked phone match.</p>}
 <p className="text-xs text-muted-foreground">Chola journals may include other channels. DMI and Chola allocations require verification. Phone matches are candidates only. No sales or settlements are added by this comparison.</p>
 {notice==="invalid"&&<p role="alert">Check the reconciliation file.</p>}
 {notice==="saved"&&<p role="status">Monthly comparison saved.</p>}
 <form action={upload} className="flex flex-wrap items-center gap-3"><input type="file" aria-label="Monthly reconciliation JSON" name="file" accept=".json" required/><button className="rounded bg-primary text-primary-foreground p-2">Import monthly comparison</button></form>
 </section>;
}
