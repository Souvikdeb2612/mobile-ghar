import {getDb} from "../db";
import {reconcile,type Receipt,type Line} from "@/lib/bill-audit";
import {saleBranch} from "@/lib/device-ledger";
import {salePayments} from "./sale-payments";
import {unitCosts} from "./reports";
import {saleCost} from "@/lib/purchase-cost";
import {normaliseCode} from "@/lib/utils";
export async function ledger(from:string,to:string,branch="",method="",db=getDb()){
 const pool=db.$client;
 const [r,p,b,c,fees]=await Promise.all([
 pool.query<Receipt>(`select r.id,r.bill_no bill,r.sale_date::text AS day,r.status,r.issue,r.links from tally_receipts r join tally_sources s on s.id=r.source_id where upper(trim(s.company))='MOBILE GHAR' and s.token_hash is not null and r.sale_date between $1 and $2 order by r.sale_date desc,r.bill_no`,[from,to]),
 pool.query<Line>(`select p.id,p.customer_id customer,p.bill_no bill,p.purchase_date::text AS date,p.amount_paise amount,p.is_phone phone,coalesce(b.name,'Unassigned') brand,concat_ws(' ',p.model,p.variant) model,p.imei1,p.imei2 from purchases p join customers c on c.id=p.customer_id left join brands b on b.id=p.brand_id where p.archived_at is null and c.archived_at is null and p.purchase_date between $1 and $2`,[from,to]),
 pool.query(`select v.status,v.voucher_no,v.invoice_paise,v.supplier,v.issue,v.voucher_date::text AS day from tally_supplier_vouchers v join tally_sources s on s.id=v.source_id where upper(trim(s.company))='MOBILE GHAR' and s.token_hash is not null and v.voucher_date between $1 and $2`,[from,to]),
 unitCosts(db,to),
 pool.query(`select a.kind,a.number,a.day::text AS day,a.body->>'reference' ref,a.body->>'gross' gross from tally_audit_rows a join tally_audit_runs u on u.id=a.run_id join tally_sources s on s.id=u.source_id where s.token_hash is not null and upper(trim(s.company))='MOBILE GHAR' and a.kind='credits' and a.body->>'cancelled'='false' and a.run_id=(select id from tally_audit_runs where source_id=s.id order by requested_at desc limit 1)`),
 ]);
 const payments=await salePayments(db,p.rows.map(l=>l.id));
 const bills=reconcile(r.rows,p.rows).map(x=>{
 const site=saleBranch(x.bill);
 const pay=payments.get(x.items[0]?.id??-1);
 const split=pay?.status==="split"&&pay.receiptId===x.r?.id&&pay.billPaise===x.amount?pay:null;
 const reason=x.reason||(fees.rows.some(row=>normaliseCode(row.ref)===x.bill)?"Credit note reference · review return":"");
 const cash=split?.cashPaise??0,card=split?.cardPaise??0,upi=split?.explicitUpi??split?.upiPaise??0,finance=split?.financePaise??0;
 const other=split?split.otherPaise+split.pineLabsPaise+split.upiPaise-upi-card:0;
 const lender=split?.lenders.join(" + ")??"";
 const review=[site==="Unassigned"?"Branch":"",!split?"Payment":split.unsettledPaise?"Part paid":other?"Bank / terminal":"",split?.unknownLender||finance&&!lender?"Lender":"",split?.extraPaise?"Excess":"",[cash,card,upi,finance,other].some(v=>v<0)?"Negative split":""].filter(Boolean).join(", ");
 const costs=x.items.map(i=>saleCost(i,c)?.costPaise??null);
 const cost=costs.length&&costs.every(v=>v!==null)?costs.reduce((n,v)=>n+v,0):null;
 return {...x,reason,review,site,cash,card,upi,finance,other,lender,cost,phones:x.items.filter(i=>i.phone).length,known:!!split};
 }).filter(x=>(!branch||branch===x.site)&&(!method||(!x.reason&&({cash:x.cash,card:x.card,upi:x.upi,finance:x.finance,other:x.other,review:x.review}[method]))));
 const matched=bills.filter(x=>!x.reason);
 const totals=(items:typeof matched)=>({
 sales:items.reduce((n,x)=>n+x.amount,0),phones:items.reduce((n,x)=>n+x.phones,0),count:items.length,
 cash:items.reduce((n,x)=>n+x.cash,0),card:items.reduce((n,x)=>n+x.card,0),upi:items.reduce((n,x)=>n+x.upi,0),finance:items.reduce((n,x)=>n+x.finance,0),other:items.reduce((n,x)=>n+x.other,0),
 cost:items.reduce((n,x)=>n+(x.cost??0),0),gross:items.reduce((n,x)=>n+(x.cost===null?0:x.amount-x.cost),0),costed:items.filter(x=>x.cost!==null).length
 });
 const inventory=b.rows.filter(x=>x.status==="saved"&&x.invoice_paise>0);
 return {bills,matched,total:totals(matched),branches:["Silchar","Irongmara","Unassigned"].map(site=>({site,...totals(matched.filter(x=>x.site===site))})),
 purchases:inventory.reduce((n,x)=>n+x.invoice_paise,0),suppliers:b.rows,credits:fees.rows.filter(x=>x.day>=from&&x.day<=to)};
}
