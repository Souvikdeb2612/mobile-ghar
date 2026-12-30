import {it,expect} from "vitest";
import {companyLedger} from "@/lib/company-ledger";
const bill={supplier:"A",status:"saved",invoice_paise:10000000,items:[{name:"Realme",quantity:3}]};
const stock=[{name:"REALME",value:30000,qty:1}];
const balances=[{name:"A",paid:6000000,due:4000000}];
it("subtracts outstanding purchases from stock, excluding cancellations",()=>{
 expect(companyLedger([bill,{...bill,status:"cancelled"}],stock,balances).rows[0]).toMatchObject({net:-1000000,pending:4000000,count:1});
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
it("combines Vivo and Poco from one supplier, keeping opening dues separate",()=>{
 const bills=["Vivo","Poco"].map(name=>({...bill,supplier:"Test Telecom",invoice_paise:5000000,items:[{name,quantity:2}]}));
 const items=["Vivo","Poco"].map(name=>({name,qty:1,value:15000}));
 const result=companyLedger(bills,items,[{name:"Test Telecom",paid:6000000,due:4500000}]);
 expect(result.rows).toHaveLength(1);
 expect(result.rows[0]).toMatchObject({stock:3000000,net:-1000000,due:4500000,pending:4000000});
});
it("groups both Star accounts without treating a missing payment feed as zero",()=>{
 const names=["STAR TELE COM","STAR TELECOM (POCO)"];
 const bills=names.map(supplier=>({...bill,supplier}));
 const parts=names.map(name=>({name,paid:8000000,due:2000000}));
 const merged=companyLedger(bills,stock,parts);
 expect(merged.rows).toHaveLength(1);
 expect(merged.rows[0]).toMatchObject({count:2,stock:3000000,net:-1000000,due:4000000});
 expect(companyLedger(bills,stock,parts.slice(0,1)).rows[0]?.net).toBeNull();
});
