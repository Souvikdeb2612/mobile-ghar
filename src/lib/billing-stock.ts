import {stockVisible} from "./stock-category";

export type PhoneOption={name:string;group:string;qty:number};
export function availablePhones(items:PhoneOption[]){
  return items.filter(i=>stockVisible(i,"phones") && i.qty>=1)
    .map(({name,group,qty})=>({name,group,qty}))
    .sort((a,b)=>a.name.localeCompare(b.name));
}
const compact=(s:string)=>s.toLowerCase().replace(/[^a-z0-9]/g,"");
export function searchPhones(items:PhoneOption[],query:string){
  const words=query.split(/\s+/).map(compact).filter(Boolean);
  return items.filter(i=>{
    const key=compact(i.group+" "+i.name);
    return words.every(w=>key.includes(w));
  });
}
