import {it,expect} from "vitest";
import {companyLedger} from "@/lib/company-ledger";
const bill={supplier:"A",status:"saved",invoice_paise:10000000,items:[{name:"Realme",quantity:3}]};
const stock=[{name:"REALME",value:30000,qty:1}];
const balances=[{name:"A",paid:6000000,due:4000000}];
it("uses closing due separately from purchases, excluding cancellations",()=>{
 expect(companyLedger([bill,{...bill,status:"cancelled"}],stock,balances).rows[0]).toMatchObject({net:-1000000,difference:-7000000,count:1});
});
it("does not assign shared stock to either supplier",()=>{
 const result=companyLedger([bill,{...bill,supplier:"B"}],stock,balances);
 expect(result.rows.every(r=>r.stock===null&&r.net===null)).toBe(true);
});
it("does not invent balances or stock",()=>{
 expect(companyLedger([bill],stock,null).rows[0]).toMatchObject({paid:null,due:null,net:null});
 for(const items of [null,[{...stock[0]!,qty:-1}],[{...stock[0]!,qty:5}]])
 expect(companyLedger([bill],items,balances).rows[0]?.net).toBeNull();
});
