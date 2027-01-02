import {expect,it} from "vitest";
import {auditSales,checkBillOrder,monthlyBills,phoneHold,compareOrders,snapshot,providerIndex,phoneCheck} from "@/lib/month-check";
const sample={month:"2025-05",asOf:"2025-05-03",bills:10,salt:"a".repeat(32),expected:[1,0,1,0,0],mail:[1,0,1,0,0],bajaj:[[2,"b".repeat(64)]]};
it("validates the period, rejects duplicate tags and unexpected personal fields",()=>{
 expect(snapshot.safeParse(sample).success).toBe(true);
 for(const v of [{...sample,phone:"demo"},{...sample,asOf:"2025-04-30"},{...sample,bajaj:[...sample.bajaj,...sample.bajaj],mail:[2,0,0,0,0]}])expect(snapshot.safeParse(v).success).toBe(false);
});
it("does not promote a shared phone to a match",()=>{
 expect(phoneCheck(["a","b","c"],["a","b","b"])).toEqual({matched:1,shared:1,missing:1});
});
it("keeps lenders distinct",()=>{
 expect(["Bajaj Finance","Poonawalla Fincorp","TVS Credit","Cholamandalam","DMI Finance","DMI Chola"].map(providerIndex)).toEqual([0,1,2,3,4,-1]);
});

it("collapses duplicate DO copies and refuses ambiguous bills or phones",()=>{
 const row={bank:"DMI Finance",ref:"A1",phone:"9000000000",day:"2025-01-01"};
 const p={mobile:"+91 9000000000",bill:"X",lenders:["DMI"]};
 expect(compareOrders([row,row],[p])).toEqual({orders:1,candidates:1,ambiguous:0,missing:0});
 expect(compareOrders([row],[p,p]).ambiguous).toBe(1);
 expect(compareOrders([row,{...row,ref:"A2"}],[p]).ambiguous).toBe(2);
 expect(compareOrders([row],[{...p,lenders:["TVS"]}]).missing).toBe(1);
 expect(compareOrders([row,{...row,phone:""}],[p]).ambiguous).toBe(1);
});

it("includes mobile holds once and moves them to saved without double counting",()=>{
 const r={bill:"a / 1",status:"review",issue:phoneHold,linked:false};
 expect(monthlyBills([r])).toMatchObject({total:1,saved:0,pending:["A/1"]});
 expect(monthlyBills([r,{...r,bill:"A/1",status:"saved"}])).toMatchObject({total:1,saved:1,pending:[],duplicates:1});
 expect(monthlyBills([r,r])).toMatchObject({total:0,held:1});
 expect(monthlyBills([{...r,status:"cancelled"},{...r,bill:"(missing)"},{...r,linked:true},{...r,bill:"b",issue:"Duplicate IMEI"}])).toMatchObject({total:0,held:3});
});

it("counts a verified previously linked sale once while keeping ambiguous and cancelled bills out",()=>{
 const r={bill:"X/1",status:"review",issue:"Conflicting versions",linked:true,active:true};
 expect(monthlyBills([r])).toMatchObject({total:1,prior:["X/1"],saved:0});
 expect(monthlyBills([r,r])).toMatchObject({total:0,held:1});
 expect(monthlyBills([{...r,active:false}]).total).toBe(0);
 expect(monthlyBills([{...r,status:"cancelled"}]).total).toBe(0);
 expect(monthlyBills([r,{...r,status:"saved"}])).toMatchObject({total:1,prior:[]});
});

it("shows unresolved lender identities only in the provisional count",()=>{
 const r={bill:"X/9",status:"review",issue:"Check lender aliases in Settings → Lenders and brands.",linked:false};
 expect(monthlyBills([r])).toMatchObject({total:1,lenderPending:["X/9"],saved:0});
 expect(monthlyBills([r,r]).total).toBe(0);
 expect(monthlyBills([{...r,linked:true}]).total).toBe(0);
 expect(monthlyBills([{...r,status:"cancelled"}]).total).toBe(0);
 expect(monthlyBills([r,{...r,status:"saved"}])).toMatchObject({total:1,lenderPending:[],saved:1});
 expect(monthlyBills([{...r,issue:"Check for an invalid or duplicate IMEI."}]).total).toBe(0);
});

it("requires matching bill, date and unique DO and rejects conflicting lenders",()=>{
 const o={bill:"X/1",date:"2025-01-01",ref:"D1",bank:"DMI Finance"};
 const check=(a:typeof o[],ledger="DMI")=>checkBillOrder("x/1",o.date,ledger,a);
 expect(check([o,o])).toContain("ledger agrees");
 expect(check([])).toContain("No DO");
 for(const r of [{...o,date:""},{...o,bill:"X/2"},{...o,ref:"D2"}])expect(check([o,r])).toContain("Conflicting");
 expect(check([o],"TVS")).toContain("Conflicting");
});

it("uses near matches as leads only and blocks reuse of a DO on a saved sale",()=>{
 const r={bill:"MG/X/1",ledger:"Example Buyer",day:"2025-02-01",status:"review"};
 const base={bill:r.bill,day:"",date:r.day,name:r.ledger,model:"Demo 1",phone:"9000000000",ref:"",bank:""};
 const order={...base,bill:"DO-A",ref:"A",day:r.day,name:"Example Byer",phone:"9000000011",bank:"DMI"};
 expect(auditSales([r],[base,order])[0]?.label).toContain("within 2");
 expect(auditSales([r,{...r,bill:"MG/X/2",status:"saved"}],[base,order])[0]?.label).toContain("shared");
 expect(auditSales([r],[{...order,day:"2025-02-02"}])[0]?.label).toContain("No linked");
});

it("splits explicitly labelled Samsung from ordinary Chola and validates owner totals",async()=>{
 const {storeCounts}=await import("@/lib/month-check");
 expect(providerIndex("Samsung Chola Finance")).toBe(5);
 expect(providerIndex("Chola Finance")).toBe(3);
 expect(providerIndex("Samsung")).toBe(-1);
 expect(storeCounts("12,3,1,2,1,0,1")).toEqual({bills:12,files:[3,1,2,1,0,1]});
 expect(storeCounts("12,,1,2")).toBeNull();
 expect(storeCounts("12,-3,1,2,1,0,1")).toBeNull();
});
