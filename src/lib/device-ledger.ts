import {isValidImei} from "./imei";
export function saleBranch(bill:string){
 const number=bill.toUpperCase().replace(/\s+/g,"");
 return /^MG\/IR\/\d+$/.test(number)?"Irongmara":/^MG\/SIL\/\d+$/.test(number)?"Silchar":"Unassigned";
}
export type Device={
 earlier?:boolean;mismatch?:boolean;quantity?:string|null;devices?:string;imei:string;model:string;units:number;sourceCount:number;invoice:string;day:string;
 sold:boolean;bill:string|null;last:string|null;revision:number;returned:boolean;
};
export function location(d:Device){
 if(d.sold)return "Sold";
 if(!isValidImei(d.imei)||/^0+$/.test(d.imei)||d.units!==1||d.sourceCount!==1)return "Review";
 if(d.bill&&!d.returned)return "Check return";
 if(d.last!=="Removed"&&d.mismatch)return "Stock check";
 if(d.earlier&&!d.last)return "Opening check";
 return d.last??"Silchar";
}
export function destination(d:Device,action:string,to:string){
 const from=location(d);
 if(action==="Adjust out"&&["Silchar","Irongmara"].includes(from))return "Removed";
 if(!["Silchar","Irongmara"].includes(to))return null;
 if(action==="Verify opening"&&from==="Opening check")return to;
 if(action==="Transfer"&&["Silchar","Irongmara"].includes(from)&&from!==to)return to;
 if(action==="Restore"&&from==="Removed")return to;
 if(action==="Return"&&from==="Check return")return to;
 return null;
}
