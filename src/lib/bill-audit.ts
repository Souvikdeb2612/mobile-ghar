import {normaliseCode} from "./utils";
export type Receipt={id:number;bill:string;day:string;status:string;issue:string|null;links:{id:number}[]};
export type Line={id:number;bill:string;date:string;amount:number;phone:boolean;brand:string;model:string;imei1:string|null;imei2:string|null;customer:number};
export function reconcile(receipts:Receipt[],lines:Line[]){
 const groups=new Map<string,{receipts:Receipt[];lines:Line[]}>();
 function group(code:string){
  const entry=groups.get(code)??{receipts:[],lines:[]};
  groups.set(code,entry);return entry;
 }
 for(const r of receipts)group(normaliseCode(r.bill)||"Missing Tally #"+r.id).receipts.push(r);
 for(const p of lines)group(normaliseCode(p.bill)||"Missing app #"+p.id).lines.push(p);
 return [...groups].map(([bill,{receipts:rs,lines:items}])=>{
  const r=rs[0],day=r?.day??items[0]!.date;
  const ids=new Set(r?.links.map(l=>l.id));
  let reason="";
  if(!r)reason="Missing in Tally sync";
  else if(rs.length>1)reason="Duplicate bill number";
  else if(r.status==="cancelled")reason="Cancelled";
  else if(r.status!=="saved")reason=r.issue||"Needs review";
  else if(!items.length)reason="Missing in app";
  else if(items.some(p=>p.date!==day))reason="Date mismatch";
  else if(items.some(p=>p.amount<=0))reason="Invalid amount";
  else if(ids.size!==items.length||ids.size!==r.links.length||items.some(p=>!ids.has(p.id))||new Set(items.map(p=>p.customer)).size!==1)reason="Item or customer mismatch";
  return {bill,day,reason,items,r,amount:items.reduce((n,p)=>n+p.amount,0),tally:rs.length,app:!!items.length};
 });
}
export function csvField(value:unknown){
 const s=String(value??"");
 return '"'+((typeof value==="string"&&/^\s*[=+@-]/.test(s)?"'":"")+s).replaceAll('"','""')+'"';
}
