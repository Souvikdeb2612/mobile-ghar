import {randomUUID} from "node:crypto";
import Link from "next/link";
import {redirect} from "next/navigation";
import {getPool} from "@/server/db";
import {requirePermission} from "@/server/session";
import {location,destination,type Device} from "@/lib/device-ledger";
import {formatDateTime} from "@/lib/dates";
import {Button} from "@/components/ui/button";
import {Input,NativeSelect} from "@/components/ui/input";

import {query} from "@/server/services/device-query";
async function move(data:FormData){
 "use server";
 const user=await requirePermission("manageSettings");
 const val=(key:string)=>String(data.get(key)??"").trim();
 const imei=val("imei"),reason=val("reason"),action=val("action");
 const client=await getPool().connect();
 let saved=false;
 try{
  await client.query("BEGIN ISOLATION LEVEL SERIALIZABLE");
  const d=(await client.query<Device>(query,[imei])).rows[0];
  const to=d&&destination(d,action,val("to"));
  if(!d||!to||!reason||reason.length>250||String(d.revision)!==val("revision")||location(d)!==val("from"))throw Error("stale");
  await client.query("INSERT INTO device_moves(id,imei,revision,destination,action,reason,actor) VALUES($1,$2,$3,$4,$5,$6,$7)",[val("id"),imei,d.revision+1,to,action,reason,user.id]);
  await client.query("COMMIT");saved=true;
 }catch{await client.query("ROLLBACK")}finally{client.release()}
 redirect("/stock/devices?status="+(saved?"saved":"blocked")+"&q="+encodeURIComponent(imei));
}
export default async function Devices({searchParams}:PageProps<"/stock/devices">){
 await requirePermission("viewReports");
 const {q,branch,status}=await searchParams;
 const term=typeof q==="string"?q.trim().toLowerCase():"";
 const db=getPool();
 const rows=(await db.query<Device>(query,[null])).rows;
 const states=["Silchar","Irongmara","Sold","Review","Opening check","Stock check","Check return","Removed"];
 const matches=rows.filter(r=>(!branch||location(r)===branch)&&[r.model,r.imei,r.invoice,r.bill].some(x=>x?.toLowerCase().includes(term)));
 const history=(await db.query<{imei:string;action:string;destination:string;reason:string;created_at:Date}>(`SELECT imei,action,destination,reason,created_at FROM device_moves WHERE $1='' OR imei=$1 ORDER BY created_at DESC LIMIT 50`,[/^\d{15}$/.test(term)?term:""])).rows;
 return <div className="space-y-4"><Link href="/stock">← Stock ledger</Link><h1 className="text-xl font-semibold">IMEI inventory</h1>
 <p>Provisional locations for synced devices. Opening check covers purchases before sales coverage. Stock check means missing or conflicting Tally totals. Purchases start in Silchar. Transfers and adjustments affect this register only. Confirm physical returns after reversing the sale in Tally. Check ambiguous IMEI batches separately.</p>
 {status&&<p role="status">{status==="saved"?"Movement saved":"Not saved. Check location and refresh."}</p>}
 <div className="flex flex-wrap gap-3">{states.map(s=><Link className="panel p-3" key={s} href={"/stock/devices?branch="+encodeURIComponent(s)}>{s} · {rows.filter(r=>location(r)===s).length}</Link>)}</div>
 <form className="flex flex-wrap gap-2"><Input aria-label="Find device" name="q" defaultValue={term} placeholder="Model, IMEI or bill number"/><NativeSelect name="branch" defaultValue={String(branch??"")} aria-label="Location"><option value="">All</option>{states.map(s=><option key={s}>{s}</option>)}</NativeSelect><Button>Search</Button></form>
 <p>{matches.length} devices · showing up to 100. Search for a specific IMEI to view its history.</p>
 {matches.slice(0,100).map(d=><section className="panel p-4 space-y-2" key={d.imei}><strong>{d.model} · {location(d)}</strong><p>{d.imei} · Purchase {d.invoice} · {d.day} {d.bill&&" · Sale "+d.bill} · Model IMEIs {d.devices} · Tally quantity {d.quantity??"unverified"}</p>
 {!["Sold","Review","Stock check"].includes(location(d))&&<details><summary>Record movement</summary>
 <form className="grid gap-2 sm:grid-cols-2" action={move}>
 {Object.entries({imei:d.imei,id:randomUUID(),revision:d.revision,from:location(d)}).map(([k,v])=><input key={k} type="hidden" name={k} value={v}/>)}
 <NativeSelect name="action" aria-label="Movement" required><option value="">Choose movement</option>{(location(d)==="Opening check"?["Verify opening"]:location(d)==="Removed"?["Restore"]:location(d)==="Check return"?["Return"]:["Transfer","Adjust out"]).map(a=><option key={a}>{a}</option>)}</NativeSelect>
 <NativeSelect name="to" aria-label="Destination"><option value="">Destination (omit for removal)</option><option>Silchar</option><option>Irongmara</option></NativeSelect>
 <Input name="reason" placeholder="Reason or transfer reference" maxLength={250} required/><Button>Confirm movement</Button></form></details>}</section>)}
 <h2 className="font-semibold">Recent movement history</h2>{history.map((m,i)=><p key={i}>{formatDateTime(m.created_at)} · {m.imei} · {m.action} → {m.destination} · {m.reason}</p>)}</div>
}
