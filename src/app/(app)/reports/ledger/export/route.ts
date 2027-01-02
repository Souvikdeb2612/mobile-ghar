import {requirePermission} from "@/server/session";
import {reportFilter} from "@/server/services/reports";
import {ledger} from "@/server/services/ledger";
import {csvField} from "@/lib/bill-audit";
export async function GET(req:Request){
 await requirePermission("viewReports");
 const p=Object.fromEntries(new URL(req.url).searchParams);
 const {from,to}=reportFilter(p);
 if(from>to)return new Response("Invalid dates",{status:400});
 const l=await ledger(from,to,p.branch,p.method);
 const rs:unknown[][]=[["Type","Date","Bill","Branch","Status","Phones","Value INR","Cash","UPI","Card","Finance","Lenders","Other","Cost","Brands / models"]];
 for(const b of l.bills)rs.push(["Sale",b.day,b.bill,b.site,b.reason||b.review||"Matched",b.phones,b.app?b.amount/100:null,...[b.cash,b.upi,b.card,b.finance].map(v=>b.known&&!b.reason?v/100:null),b.lender,b.known&&!b.reason?b.other/100:null,b.cost===null||b.reason?null:b.cost/100,b.items.map(i=>i.brand+" "+i.model).join(" | ")]);
 for(const v of l.suppliers)rs.push(["Supplier purchase",v.day,v.voucher_no,"All stores",v.issue||v.status,null,v.invoice_paise===null?null:v.invoice_paise/100]);
 for(const v of l.credits)rs.push(["Credit note",v.day,v.number,"All stores","Review",null,v.gross]);
 return new Response("\uFEFF"+rs.map(row=>row.map(csvField).join(",")).join("\r\n"),{headers:{"Content-Type":"text/csv; charset=utf-8","Cache-Control":"private, no-store","Content-Disposition":'attachment; filename="ledger.csv"'}});
}
