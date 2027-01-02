import {z} from "zod";
import {createHash} from "node:crypto";
import {getPool} from "@/server/db";
import {actionUser,requirePermission} from "@/server/session";
import {redirect} from "next/navigation";
import {formatPaise} from "@/lib/money";
import type {StockItem} from "@/server/tally/stock";
const snapshot=z.strictObject({company:z.literal("MOBILE GHAR"),asOf:z.iso.date(),rows:z.array(z.tuple([z.string().max(120),z.string().max(60),z.int().positive(),z.string().trim().min(1).max(500),z.number().nullable(),z.number().nullable(),z.number().nullable()])).min(1).max(5000)});
async function upload(form:FormData){
 "use server";
 const user=await actionUser("runImports");
 if(user.username!=="owner")throw Error("Owner only");
 const input=String(form.get("snapshot"));
 if(input.length>500000)throw Error("Check file size");
 const data=snapshot.parse(JSON.parse(input));
 const hash=createHash("sha256").update(JSON.stringify(data)).digest("hex");
 await getPool().query("INSERT INTO settings(key,value,updated_by) VALUES ($1,$2::jsonb,$3) ON CONFLICT DO NOTHING",["stock.review."+hash,JSON.stringify(data),user.id]);
 redirect("/reports/ledger/stock#stock-check");
}
const normal=(x:string)=>x.trim().replace(/\s+/g," ").toUpperCase();
export default async function StockCheck(){
 const user=await requirePermission("viewReports");
 const db=getPool();
 const {rows:[saved]}=await db.query("SELECT value FROM settings WHERE key LIKE 'stock.review.%' ORDER BY created_at DESC LIMIT 1");
 const data=snapshot.safeParse(saved?.value).data;
 const {rows}=await db.query<{day:string;items:StockItem[]}>(`SELECT b.as_of::text AS day,b.items FROM tally_stock b JOIN tally_sources s ON s.id=b.source_id WHERE s.token_hash IS NOT NULL AND upper(trim(s.company))='MOBILE GHAR'`);
 const stock=rows.length===1?rows[0]:undefined;
 const list=(data?.rows??[]).map(([file,brand,row,name,qty,rate,value])=>{
 const matches=stock?.items.filter(i=>normal(i.name)===normal(name))??[];
 const app=matches.length===1?matches[0]:undefined;
 const delta=app&&qty!==null?app.qty-qty:null;
 const val=app&&app.value!=null?Math.round(app.value*100)*(app.qty<0?-1:1):null;
 const reason=qty===null?"No Excel quantity":!app?matches.length?"Ambiguous":"No app item":qty<0||app.qty<0?"Negative":delta!==0?"Quantity differs":val===null||value===null?"Check value":Math.round(value*100)!==val?"Value differs":stock?.day!==data?.asOf?"Same figures · different date":"Matched";
 return {file,brand,row,name,qty,rate,value,delta,val,app,reason};
 });
 return <main className="space-y-4"><h1>Stock reconciliation</h1>
 {user.username==="owner"&&<form action={upload}><textarea id="snapshot" name="snapshot" aria-label="Excel snapshot JSON" required/><button className="p-2 bg-primary text-white">Stage comparison only</button></form>}
 <section id="stock-check" className="panel p-4"><p>Excel {data?.asOf??"not loaded"} · App Tally snapshot {stock?.day??"unavailable"} · Source rows {list.length}</p>
 <p>Excel quantity present {list.filter(x=>x.qty!==null).length} · Net pcs {list.reduce((n,x)=>n+(x.qty??0),0)} · Exact model names found with quantity {list.filter(x=>x.app&&x.qty!==null).length}</p>
 {Array.from(new Set(list.map(x=>x.reason)),r=><p key={r}>{r} · {list.filter(x=>x.reason===r).length}</p>)}
 <p>Excel closing rates are not selling prices. Blank quantities are unknown. The app stock is the last Tally snapshot. No independent physical count.</p></section>
 <details open><summary>Quantity differences and negative lines</summary>{list.filter(x=>x.reason==="Negative"||x.reason==="Quantity differs").map(x=><p key={x.file+x.row}>Stock check · {x.name} · Excel {x.qty} · App {x.app?.qty} · {x.reason}</p>)}</details>
 <div className="overflow-auto"><table className="text-sm"><thead><tr>{["File / row","Brand","Model / variant","Excel pcs","App pcs","App − Excel","Excel rate","Excel value","App value","Check"].map(h=><th key={h}>{h}</th>)}</tr></thead>
 <tbody>{list.map((x,i)=><tr key={i} className="border-t">{[x.file+" #"+x.row,x.brand,x.name,x.qty,x.app?.qty,x.delta,x.rate,x.value,formatPaise(x.val),x.reason].map((v,j)=><td key={j} className="p-2">{v??"—"}</td>)}</tr>)}</tbody></table></div></main>
}
