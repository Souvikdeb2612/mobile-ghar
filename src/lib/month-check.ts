import {normaliseCode} from "./utils";
import {z} from "zod";
import {isPlainDate} from "./dates";
export const providers=["Bajaj","Poonawalla","TVS","Chola","DMI","Samsung Chola"];
const count=z.number().int().min(0).max(999999);
export const snapshot=z.strictObject({
 month:z.string().regex(/^20\d\d-\d\d$/),asOf:z.string().refine(isPlainDate),
 salt:z.string().regex(/^[a-f0-9]{32}$/),bills:count,
 expected:z.array(count).length(5),mail:z.array(count).length(5),
 bajaj:z.array(z.tuple([z.number().int().min(1).max(31),z.string().regex(/^[a-f0-9]{64}$/)])).max(3000)
}).refine(v=>v.asOf.slice(0,7)===v.month&&v.mail[0]===v.bajaj.length&&
 new Set(v.bajaj.map(x=>x[1])).size===v.bajaj.length&&v.bajaj.every(x=>x[0]<=Number(v.asOf.slice(8))));
export function providerIndex(name:string){
 const s=name.replace(/^Unmapped · /,"").trim();
 const matches=[/\bbajaj\b/i,/\bpoona?walla(?:h)?\b/i,/\btvs\b/i,/\bchola(?:mandalam)?\b/i,/\bdmi\b/i].map(r=>r.test(s));
 if(matches[3]&&/\bsamsung\b/i.test(s)&&matches.filter(Boolean).length===1)return 5;
 return matches.filter(Boolean).length===1?matches.indexOf(true):-1;
}
export function phoneCheck(tags:string[],linked:string[]){
 const counts=new Map<string,number>();
 for(const id of linked) counts.set(id,(counts.get(id)??0)+1);
 const matched=tags.filter(t=>counts.get(t)===1).length;
 const shared=tags.filter(t=>(counts.get(t)??0)>1).length;
 return {matched,shared,missing:tags.length-matched-shared};
}

type Order={bank:string; ref:string; phone:string; day:string};
type Payment={mobile:string; bill:string; lenders:string[]};
const mobile=(value:string)=>value.replace(/\D/g,"").replace(/^(?:91|0)(?=[6-9]\d{9}$)/,"");
export function compareOrders(rows:Order[], payments:Payment[]){
 const orders=new Map<string,Order>(), conflicts=new Set<string>();
 const key=(s:string)=>s.trim().toUpperCase();
 const bank=(s:string)=>providerIndex(s)>=0?providers[providerIndex(s)]!:key(s);
 for(const r of rows){
   if(!key(r.ref)||!key(r.bank))continue;
   const id=bank(r.bank)+"|"+key(r.ref);
   const old=orders.get(id);
   if(old&&(mobile(old.phone)!==mobile(r.phone)||old.day!==r.day))conflicts.add(id);
   orders.set(id,r);
 }
 const phones=new Map<string,number>(), bills=new Map<string,number>();
 for(const r of orders.values())phones.set(mobile(r.phone),(phones.get(mobile(r.phone))??0)+1);
 for(const p of payments)bills.set(key(p.bill),(bills.get(key(p.bill))??0)+1);
 let candidates=0, ambiguous=0, missing=0;
 for(const [id,r] of orders){
   const n=mobile(r.phone);
   if(conflicts.has(id)||!/^[6-9]\d{9}$/.test(n)||phones.get(n)!==1){ambiguous++;continue}
   const hits=payments.filter(p=>mobile(p.mobile)===n&&p.lenders.some(l=>bank(l)===bank(r.bank)));
   const hit=hits[0];
   if(!hit)missing++;
   else if(hits.length!==1||hit.lenders.length!==1||!key(hit.bill)||bills.get(key(hit.bill))!==1)ambiguous++;
   else candidates++;
 }
 return {orders:orders.size,candidates,ambiguous,missing};
}

export const phoneHold="Check buyer mobile in Tally.";
type Receipt={bill:string;status:string;issue:string|null;linked:boolean;active?:boolean};
export function monthlyBills(rows:Receipt[]){
 const groups=new Map<string,Receipt[]>();
 const review=new Map<string,string[]>();
 const pending:string[]=[],lenderPending:string[]=[],prior:string[]=[];
 let saved=0,held=0,duplicates=0;
 function hold(reason:string,bill:string){
   held++;
   review.set(reason,[...(review.get(reason)??[]),bill]);
 }
 for(const r of rows){
   if(r.status==="cancelled")continue;
   const code=normaliseCode(r.bill);
   if(!code||code==="(MISSING)"){hold("Missing bill number","—");continue}
   const list=groups.get(code)??[];
   list.push(r);groups.set(code,list);
 }
 for(const [code,list] of groups){
   if(list.length>1)duplicates++;
   if(list.some(r=>r.status==="saved")){saved++;continue}
   const row=list[0]!;
   if(list.length>1)hold("Repeated bill number",code);
   else if(row.status==="review"&&row.active&&row.linked)prior.push(code);
   else if(row.status==="review"&&row.issue===phoneHold&&!row.linked)pending.push(code);
   else if(row.status==="review"&&!row.linked&&row.issue==="Check lender aliases in Settings → Lenders and brands.")lenderPending.push(code);
   else hold(row.issue??"Review in Tally",code);
 }
 return {total:saved+pending.length+prior.length+lenderPending.length,lenderPending,prior,saved,pending,held,duplicates,review};
}

type BillOrder={bill:string;date:string;ref:string;bank:string};
export function checkBillOrder(bill:string,day:string,ledger:string,orders:BillOrder[]){
 const code=normaliseCode(bill);
 const index=providerIndex(ledger);
 const hint=providers[index]??"unmapped";
 if(!code||code==="(MISSING)")return "Check bill number";
 const hits=orders.filter(o=>o.ref.trim()&&normaliseCode(o.bill)===code);
 if(!hits.length)return "No DO with this bill · ledger "+hint;
 const row=hits[0]!;
 const bank=providerIndex(row.bank);
 if(bank<0||hits.some(o=>o.date!==day||o.ref!==row.ref||providerIndex(o.bank)!==bank)||
 orders.some(o=>o.ref===row.ref&&normaliseCode(o.bill)!==code)||
 (index>=0&&index!==bank))return "Conflicting reference · review";
 return "DO bill + date match · "+providers[bank]+(index===bank?" · ledger agrees":" · verify ledger");
}

type Evidence={bill:string;date:string;day:string;name:string;model:string;phone:string;ref:string;bank:string};
const norm=(s:string)=>s.toLowerCase().replace(/[^\p{L}\p{N}]/gu,"");
function closeName(a:string,b:string){
 if(a===b)return a.length>=5;
 if(Math.min(a.length,b.length)<6||Math.abs(a.length-b.length)>1)return false;
 let i=0;
 while(a[i]===b[i])i++;
 return a.slice(i+Number(a.length>=b.length))===b.slice(i+Number(b.length>=a.length));
}
export function auditSales(receipts:{bill:string;day:string;ledger:string;status:string}[],records:Evidence[]){
 const used=new Map<string,number>();
 const findings=receipts.map(r=>{
  const code=normaliseCode(r.bill);
  const base=records.filter(x=>code&&normaliseCode(x.bill)===code&&x.date===r.day);
  const hits=new Map<string,string>();
  for(const o of records){
    if(!o.ref)continue;
    const direct=base.includes(o);
    if(!direct&&(o.day!==r.day||/^MG\//i.test(o.bill)))continue;
    const identity=base.length===1?base[0]:undefined;
    const n=norm(identity?.name||r.ledger);
    const name=closeName(n,norm(o.name));
    const model=identity&&norm(identity.model).length>3&&norm(identity.model)===norm(o.model);
    const a=mobile(identity?.phone||""),b=mobile(o.phone);
    const diff=/^[6-9]\d{9}$/.test(a)&&/^[6-9]\d{9}$/.test(b)?[...a].filter((c,i)=>c!==b[i]).length:99;
    const why=direct?"Bill + date":name&&model&&diff<=2?"Name + model + phone within 2 digits":name&&diff===0?"Name + phone":name&&model?"Name + model":name?"Name only":diff===0?"Phone only":"";
    if(!why)continue;
    const key=o.bank+"|"+o.ref;
    hits.set(key,why+" · "+(providers[providerIndex(o.bank)]??"other lender"));
  }
  for(const k of hits.keys())used.set(k,(used.get(k)??0)+1);
  return {r,hits,base:base.length};
 });
 return findings.filter(x=>x.r.status==="review").map(({r,hits,base})=>{
 const match=hits.entries().next().value;
 const label=!match?(base?"EMI record only":"No linked evidence"):hits.size>1||used.get(match[0])!==1||base>1?"Ambiguous / shared DO":match[1];
 return {bill:r.bill,day:r.day,label};
 });
}

export function storeCounts(raw:string){
 const fields=raw.trim().split(/[, ]+/);
 if(fields.length!==providers.length+1||fields.some(f=>!/^\d{1,6}$/.test(f)))return null;
 const [bills,...files]=fields.map(Number);
 return {bills:bills!,files};
}
