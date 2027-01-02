import {commitStaged} from "@/server/tally/sync";
import {getDb} from "@/server/db";
import {toActor} from "@/server/session";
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
async function commit(form:FormData){
 "use server";
 const user=await actionUser("runImports");
 if(user.username!=="owner"||form.get("checkpoint")!=="on")throw Error("Backup confirmation required");
 await commitStaged(getDb(),toActor(user),String(form.get("run")),form.get("retry")==="yes");
 redirect("/reports/ledger#scan");
}
export async function Scan(){
 const user=await requirePermission("viewReports");
 const {rows:[run]}=await getPool().query(`SELECT s.company,s.last_sync_at,(s.last_sync_at is null OR s.last_sync_at<now()-interval '15 minutes') offline,r.id,r.issue,r.touched,r.cursor_day::text AS next,r.last_day::text AS finish,
 (SELECT count(*) FROM tally_audit_rows a WHERE a.run_id=r.id) AS scanned
 FROM tally_sources s LEFT JOIN tally_audit_runs r ON r.source_id=s.id WHERE token_hash IS NOT NULL AND upper(trim(s.company))='MOBILE GHAR'
 ORDER BY r.requested_at DESC NULLS LAST LIMIT 1`);
 const active=run?.id&&run.next<=run.finish;
 const groups=run?.id?(await getPool().query(`SELECT a.kind,coalesce(a.result,case when a.body->>'cancelled'='true' then 'Cancelled' when a.kind='credits' then 'Credit note review' when a.number='' then 'Missing number' when a.copies>1 then 'Duplicate' else 'Pending comparison' end) as state,count(*) n
 FROM (SELECT *,count(*) over(partition by kind,number) copies FROM tally_audit_rows WHERE run_id=$1) a GROUP BY 1,2 ORDER BY 1,2`,[run.id])).rows:[];
 const issues=(await getPool().query(`SELECT kind,issue,count(*) n FROM (
 SELECT source_id,'Sales' kind,issue FROM tally_receipts WHERE status='review'
 UNION ALL SELECT source_id,'Purchases',issue FROM tally_supplier_vouchers WHERE status='review'
 UNION ALL SELECT source_id,'Journal',issue FROM tally_journals WHERE status='review'
 ) x JOIN tally_sources s ON s.id=x.source_id WHERE s.token_hash IS NOT NULL AND upper(trim(s.company))='MOBILE GHAR' GROUP BY 1,2 ORDER BY 1,3 DESC`)).rows;
 return <section className="panel p-4 space-y-2" id="scan">
 <h2>Historical dry run · 1 Apr 2026 – {run?.finish??todayIST()}</h2>
 <p>{run?.company??"Check connection"} · Last bill sync {run?.last_sync_at?formatDateTime(run.last_sync_at):"unknown"}</p>
 {run?.id&&<p>Scanned {run.scanned} · {active?"Waiting for connector from "+run.next:"Scan complete"} · {run.issue??"No reported scan error"} · {run.touched?formatDateTime(run.touched):"No acknowledgement yet"}</p>}
 {run&&user.username==="owner"&&!active&&<form action={requestScan}><button id="start-scan" className="bg-primary text-white p-2 rounded">Sync Tally Now</button></form>}
 {run?.offline&&<p role="alert">No recent sync. Check Tally and the Windows connector.</p>}
 {groups.map(x=><p key={x.kind+x.state}>{x.kind} · {x.state} · {x.n}</p>)}
 {run?.id&&!active&&user.username==="owner"&&<form action={commit}>
 <input type="hidden" name="run" value={run.id}/><label><input required name="checkpoint" type="checkbox"/> I verified the dry run and have a current backup</label>
 <button className="p-2 border">Safe Commit · next 50</button>
 <button className="p-2 border" name="retry" value="yes">Retry failed only</button></form>}
 <details open><summary>All pending reasons · current sync</summary>{issues.map(x=><p key={x.kind+x.issue}>{x.kind} review · {x.n} · {x.issue}</p>)}</details>
 <p>Requests a read-only scan at the next Windows connector check-in. Staged records do not change posted bills. Regular sync continues separately.</p>
 </section>
}
