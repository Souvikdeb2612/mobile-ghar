import {expect,it} from "vitest";
import {reconcile,csvField} from "@/lib/bill-audit";
const r={id:1,bill:"MG / SIL/1",status:"saved",links:[{id:2},{id:3}],issue:null,day:"2026-05-02"};
const p={id:2,bill:"mg/sil/1",date:r.day,amount:100,phone:true,customer:1,imei1:null,imei2:null,brand:"demo",model:"demo"};
it("matches by normalized bill and all active lines only",()=>{
 const lines=[p,{...p,id:3}];
 expect(reconcile([r],lines)[0]).toMatchObject({reason:"",amount:200});
 expect(reconcile([r,r],lines)[0]?.reason).toContain("Duplicate");
 expect(reconcile([r],[p])[0]?.reason).toContain("mismatch");
 expect(reconcile([{...r,status:"cancelled"}],lines)[0]?.reason).toBe("Cancelled");
 expect(reconcile([],[p])[0]?.reason).toContain("Tally");
 expect(reconcile([r],[])[0]?.reason).toContain("app");
 expect(csvField("=1")).toContain("'=");
});
