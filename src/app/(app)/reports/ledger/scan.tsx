import {getPool} from "@/server/db";
import {requirePermission,actionUser} from "@/server/session";
import {todayIST,formatDateTime} from "@/lib/dates";
import {redirect} from "next/navigation";

async function requestScan(){
 "use server";
 const user=await actionUser("runImports");
 if(user.username!=="owner")throw Error("Owner only");
 await getPool().query(`INSERT INTO tally_audit_runs(source_id,first_day,last_day,cursor_day,requested_by)
 SELECT id,'2026-04-01',$1::date,'2026-04-01',$2 FROM tally_sources WHERE token_hash IS NOT NULL
 AND upper(trim(company))='MOBILE GHAR' AND (SELECT count(*) FROM tally_sources WHERE token_hash IS NOT NULL AND upper(trim(company))='MOBILE GHAR')=1
 ON CONFLICT DO NOTHING`,[todayIST(),user.id]);
 redirect("/reports/ledger#scan");
}
export async function Scan(){
 const user=await requirePermission("viewReports");
 const {rows:[run]}=await getPool().query(`SELECT s.company,s.last_sync_at,r.id,r.issue,r.touched,r.cursor_day::text AS next,r.last_day::text AS finish,
 (SELECT count(*) FROM tally_audit_rows a WHERE a.run_id=r.id) AS scanned
 FROM tally_sources s LEFT JOIN tally_audit_runs r ON r.source_id=s.id WHERE token_hash IS NOT NULL AND upper(trim(s.company))='MOBILE GHAR'
 ORDER BY r.requested_at DESC NULLS LAST LIMIT 1`);
 const active=run?.id&&run.next<=run.finish;
 return <section className="panel p-4 space-y-2" id="scan">
 <h2>Historical dry run · 1 Apr 2026 – {run?.finish??todayIST()}</h2>
 <p>{run?.company??"Check connection"} · Last bill sync {run?.last_sync_at?formatDateTime(run.last_sync_at):"unknown"}</p>
 {run?.id&&<p>Scanned {run.scanned} · {active?"Waiting for connector from "+run.next:"Scan complete"} · {run.issue??"No reported scan error"} · {run.touched?formatDateTime(run.touched):"No acknowledgement yet"}</p>}
 {run&&user.username==="owner"&&!active&&<form action={requestScan}><button id="start-scan" className="bg-primary text-white p-2 rounded">Sync Tally Now</button></form>}
 <p>Requests a read-only scan at the next Windows connector check-in. Staged records do not change posted bills. Regular sync continues separately.</p>
 </section>
}
