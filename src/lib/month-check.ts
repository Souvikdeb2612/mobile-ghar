import {z} from "zod";
import {isPlainDate} from "./dates";
export const providers=["Bajaj","Poonawalla","TVS","Samsung / Chola","DMI"];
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
 return matches.filter(Boolean).length===1?matches.indexOf(true):-1;
}
export function phoneCheck(tags:string[],linked:string[]){
 const counts=new Map<string,number>();
 for(const id of linked) counts.set(id,(counts.get(id)??0)+1);
 const matched=tags.filter(t=>counts.get(t)===1).length;
 const shared=tags.filter(t=>(counts.get(t)??0)>1).length;
 return {matched,shared,missing:tags.length-matched-shared};
}
