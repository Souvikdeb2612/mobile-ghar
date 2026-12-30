import {PageHeader} from "@/components/page";
import {requirePermission} from "@/server/session";
import {getPool} from "@/server/db";
import {financialYearStart,todayIST,formatDateTime} from "@/lib/dates";
import {formatPaise} from "@/lib/money";
import {companyLedger,type Bill,type Balance} from "@/lib/company-ledger";
import type {StockItem} from "@/server/tally/stock";
import Link from "next/link";

const money=(n:number|null)=>n===null?"—":formatPaise(n);
type Source={id:number;company:string;items:StockItem[]|null;day:string|null;balances:Balance[]|null;position:string|null;updated:Date|null;issue:string|null};
export default async function Ledger(){
 await requirePermission("viewReports");
 const db=getPool(),today=todayIST(),start=financialYearStart(today);
 const {rows}=await db.query<Source>(`SELECT s.id,s.company,b.items,b.as_of::text AS day,h.issue,
 p.balances,p.as_of::text AS position,p.synced_at AS updated FROM tally_sources s
 LEFT JOIN tally_stock b ON b.source_id=s.id LEFT JOIN tally_stock_health h ON h.source_id=s.id
 LEFT JOIN tally_supplier_position p ON p.source_id=s.id WHERE s.token_hash IS NOT NULL ORDER BY s.company`);
 return <div className="space-y-5">
 <PageHeader title="Company ledger" description={`Suppliers · Financial year to date · ${start} to ${today}`} actions={<Link href="/imports/tally">Tally sync</Link>}/>
 {!rows.length&&<p>Connect Tally to see supplier accounts.</p>}
 {await Promise.all(rows.map(async s=>{
 const bills=await db.query<Bill>(`SELECT supplier,invoice_paise,status,
   coalesce((SELECT jsonb_agg(jsonb_build_object('name',i->>'name','quantity',i->'quantity')) FROM jsonb_array_elements(items) i),'[]'::jsonb) AS items
   FROM tally_supplier_vouchers WHERE source_id=$1 AND voucher_date BETWEEN $2 AND $3 AND status!='cancelled'`,[s.id,start,today]);
 const data=companyLedger(bills.rows,s.day===today&&!s.issue?s.items:null,s.position===today?s.balances:null);
 const negatives=data.rows.filter(r=>r.net!==null&&r.net<0);
 return <section key={s.id} className="space-y-4">
 <h2 className="font-semibold">{s.company} · {data.rows.length} supplier accounts</h2>
 <div className="grid gap-3 sm:grid-cols-3">
 <div className="panel p-4">Negative balances<p className="text-xl font-semibold text-destructive">{data.rows.some(r=>r.net!==null)?money(negatives.reduce((a,r)=>a+r.net!,0)):"—"}</p>Matched suppliers only</div>
 <div className="panel p-4">Stock · {s.day??"Not synced"}<p>{s.issue?"Check stock sync":data.unassigned+" stock lines unallocated"} · {data.review} purchases to review</p></div>
 <div className="panel p-4">Supplier balances<p>{s.updated?formatDateTime(s.updated):"Awaiting Windows sync"}</p>{s.position!==today&&"Current balances unavailable"}</div>
 </div>
 <p className="text-sm font-medium">Net balance = stock − (goods received − paid). Select a supplier to see matched items.</p>
 <div className="panel overflow-x-auto"><table className="w-full text-sm whitespace-nowrap text-right">
 <thead><tr>{["Supplier","Bills","Goods received ₹","Paid ₹","Purchase − paid ₹","Est. stock ₹","Net balance ₹","Tally closing due ₹"].map(h=><th className="p-3 first:text-left" key={h}>{h}</th>)}</tr></thead>
 <tbody>{data.rows.map(r=><tr className="border-t" key={r.name}>
 <th className="p-3 text-left">{r.lines.length?<details><summary className="cursor-pointer text-primary">{r.name} · {r.lines.length} items</summary>
 <ul className="mt-2 space-y-1 text-xs font-normal">{r.lines.map(l=><li key={l.name}>{l.name} × {l.qty} · {money(l.paise)}</li>)}</ul>
 {!r.stock && r.uncertain && <p>Partial list · verify other stock</p>}</details>:r.name}</th><td className="p-3">{r.count}</td>
 {[r.bought,r.paid,r.pending,r.stock,r.net,r.due].map((n,i)=><td key={i} className={"p-3 tabular-nums "+(i===4&&n!==null&&n<0?"text-destructive font-semibold":"")}>{money(n)}</td>)}
 </tr>)}</tbody></table></div>
 <div className="text-sm text-muted-foreground space-y-1">
 <p>Star Telecom combines STAR TELE COM and STAR TELECOM (POCO) for reporting only. Paid includes supplier debits from Payment vouchers only. The last column shows Tally’s separate closing balance, including earlier dues and adjustments. A negative due is an advance.</p>
 <p>Stock is estimated from closing values and exact item names with one supplier in synced purchases this year. Opening stock can affect this estimate. Shared or uncertain matches show —. Missing values are excluded.</p>
 <p>Red means stock is below the comparison amount. This is not profit or loss. <Link className="underline" href="/reports?view=purchases">Review purchases</Link></p></div>
 </section>;
 }))}
 </div>;
}
