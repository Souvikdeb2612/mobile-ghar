import Link from "next/link";
import {formatPaise as money} from "@/lib/money";
import {ledger} from "@/server/services/ledger";
import {requirePermission} from "@/server/session";
export async function LedgerSummary({from,to,data}:{from:string;to:string;data?:Awaited<ReturnType<typeof ledger>>}){
 await requirePermission("viewReports");
 const l=data??await ledger(from,to);
 const t=l.total;
 return <section className="panel p-4 space-y-2" id="posted-bills">
 <Link className="text-primary font-semibold" href={"/reports/ledger?from="+from+"&to="+to}>Tally reconciliation · {from} – {to} →</Link>
 <p>Synced bill numbers {l.bills.filter(x=>x.tally).length} · App bills {l.bills.filter(x=>x.app).length} · Matched {t.count} · App only {l.bills.filter(x=>!x.tally).length} · Tally only {l.bills.filter(x=>!x.app).length} · Duplicate numbers {l.bills.filter(x=>x.tally>1).length}</p>
 <p>Exceptions {l.bills.length-t.count} · Cancelled {l.bills.filter(x=>x.reason==="Cancelled").length} · Payment or branch review {l.matched.filter(x=>x.review).length}</p>
 <p className="text-lg font-semibold">Matched sales {money(t.sales)} · Phones sold {t.phones} pcs</p>
 <p>Cash {money(t.cash)} · UPI {money(t.upi)} · Explicit card {money(t.card)} · Finance {money(t.finance)} · Other / terminal {money(t.other)}</p>
 <p>Payment totals cover recorded splits only · {l.matched.filter(x=>!x.known).length} bills without verified allocation. A terminal alone does not establish card payment.</p>
 <p>All-store purchases {money(l.purchases)} · Supplier vouchers under review {l.suppliers.filter(x=>x.status==="review").length}</p>
 <p>IMEI cost {t.costed?money(t.cost):"unavailable"} · GST-inclusive gross margin {t.costed?money(t.gross):"unavailable"} · Cost coverage {t.costed}/{t.count} bills</p>
 <p className="text-sm">Posted matches only. Pending verification of credit notes, GST and rounding. Net profit unavailable without verified expenses.</p>
 {l.branches.map(b=><p key={b.site}>{b.site} · {b.count} matched bills · {b.phones} phones · {money(b.sales)} · Finance {money(b.finance)}</p>)}
 </section>
}
