export type Balance={name:string;paid:number|null;due:number};
export type Bill={supplier:string;invoice_paise:number|null;items:{name:string;quantity:number|null}[];status:string};
type Stock={name:string;qty:number;value:number|null};
export function companyLedger(bills:Bill[],stock:Stock[]|null,balances:Balance[]|null){
 const key=(s:string)=>s.trim().toLowerCase();
 const rows=new Map<string,{name:string;paid:number|null;due:number|null;bought:number;count:number;stock:number;lines:{name:string;qty:number;paise:number}[];uncertain:boolean}>();
 function row(name:string){
   const k=key(name);
   if(!rows.has(k))rows.set(k,{name,paid:null,due:null,bought:0,count:0,stock:0,lines:[],uncertain:!stock});
   return rows.get(k)!;
 }
 for(const b of balances??[]) Object.assign(row(b.name),b);
 const owners=new Map<string,Set<string>>();
 const qty=new Map<string,number>();
 let review=0,unassigned=0;
 for(const b of bills){
   if(b.status==="cancelled") continue;
   const valid=b.status==="saved" && !!b.supplier && b.invoice_paise!==null;
   if(valid){
     const r=row(b.supplier);r.bought+=b.invoice_paise!;r.count++;
     if(!b.items.length)r.uncertain=true;
   }else review++;
   for(const item of b.items){
     const k=key(item.name);
     if(!owners.has(k)) owners.set(k,new Set());
     owners.get(k)!.add(valid?key(b.supplier):"");
     qty.set(k,(qty.get(k)??0)+(item.quantity??0));
   }
 }
 for(const s of stock??[]){
   if(!s.qty)continue;
   const names=[...(owners.get(key(s.name))??[])];
   const owner=names.length===1?rows.get(names[0]!):undefined;
   if(!owner||s.qty<0||s.value===null||s.qty>(qty.get(key(s.name))??0)){
     unassigned++;
     for(const n of names){const r=rows.get(n);if(r)r.uncertain=true;}
   }else {
     const paise=Math.round(s.value*100);
     owner.stock+=paise;
     owner.lines.push({name:s.name,qty:s.qty,paise});
   }
 }
 return {review,unassigned,rows:[...rows.values()].map(r=>{
   const known=!r.uncertain && r.count>0;
   const pending=r.paid!==null && r.count>0?r.bought-r.paid:null;
   return {...r,stock:known?r.stock:null,pending,net:known&&pending!==null?r.stock-pending:null};
 }).sort((a,b)=>(a.net??Infinity)-(b.net??Infinity)||b.bought-a.bought)};
}
