import {Exceptions,Preview} from "./exceptions";
import Link from "next/link";
import {Scan} from "./scan";
import {LedgerSummary} from "./summary";
import {requirePermission} from "@/server/session";
import {ledger} from "@/server/services/ledger";
import {reportFilter} from "@/server/services/reports";
import {addDays,todayIST} from "@/lib/dates";
import {formatPaise as money} from "@/lib/money";
export default async function Ledger({searchParams}:{searchParams:Promise<Record<string,string>>}){
 await requirePermission("viewReports");
 const p=await searchParams;
 const {from,to}=reportFilter(p);
 if(from>to)return <p>Check report dates.</p>;
 const branch=p.branch||"",method=p.method||"";
 const l=await ledger(from,to,branch,method);
 const today=todayIST();
 const models=new Map<string,{amount:number;units:number}>();
 for(const x of l.matched)for(const i of x.items){
 const key=[i.brand,i.model].join(" · ");
 const m=models.get(key)??{amount:0,units:0};m.amount+=i.amount;m.units+=Number(i.phone);models.set(key,m);
 }
 const periods=[["Today",today],["7 days",addDays(today,-6)],["Month",today.slice(0,7)+"-01"],["Since April","2026-04-01"]];
 return <main className="space-y-4"><Link href="/reports">← Business reports</Link><h1 className="text-2xl font-semibold">Sales ledger & reconciliation</h1>
 <nav className="flex flex-wrap gap-4 text-primary">{periods.map(([name,start])=><Link key={name} href={"?from="+start+"&to="+today}>{name}</Link>)}</nav>
 <form className="flex flex-wrap gap-3 items-end">
 <label>From <input type="date" name="from" defaultValue={from}/></label><label>To <input type="date" name="to" defaultValue={to}/></label>
 <select name="branch" aria-label="Branch" defaultValue={branch}><option value="">All branches</option>{["Silchar","Irongmara","Unassigned"].map(x=><option key={x}>{x}</option>)}</select>
 <select name="method" aria-label="Payment" defaultValue={method}><option value="">All payments</option>{["cash","upi","card","finance","other","review"].map(x=><option key={x}>{x}</option>)}</select>
 <button className="bg-primary text-white p-2 rounded">Filter</button>
 <a className="text-primary" href={"/reports/ledger/export?"+new URLSearchParams({from,to,branch,method})}>Export CSV</a></form>
 <p>Payment filter selects whole bills including split payments. Supplier purchases and credits use dates only.</p>
 <LedgerSummary from={from} to={to} data={l}/>
 <Link className="text-primary" href="/reports/ledger/stock">Stock reconciliation · Excel and Tally →</Link>
 <Scan/>
 <Preview from={from} to={to}/>
 <Exceptions/>
 <section className="panel p-4"><h2>Finance by sale date</h2>
 {[...new Set(l.matched.filter(b=>b.finance).map(b=>b.lender))].map(name=>{
 const group=l.matched.filter(b=>b.finance&&b.lender===name);
 return <p key={name}>{name||"Needs review"} · {group.length} bills · {money(group.reduce((n,x)=>n+x.finance,0))}</p>
 })}</section>
 <details className="panel p-4"><summary>Brand and model</summary>{Array.from(models,([k,v])=><p key={k}>{k} · {v.units} phones · {money(v.amount)}</p>)}</details>
 <details className="panel p-4"><summary>Mismatch and needs review</summary>{l.bills.filter(x=>x.reason||x.review).map(x=><p key={x.bill}>{x.day} · {x.bill} · {x.reason||x.review}</p>)}</details>
 <details className="panel p-4"><summary>Credit notes · {l.credits.length} in latest scan</summary>{l.credits.map((x,i)=><p key={i}>{x.day} · {x.number} · {x.ref} · {x.gross}</p>)}</details>
 <details className="panel p-4"><summary>Matched sales by date</summary>{l.matched.map(x=><p key={x.bill}>{x.day} · {x.bill} · {x.site} · {x.phones} phones · {money(x.amount)} · {x.lender}</p>)}</details>
 </main>
}
