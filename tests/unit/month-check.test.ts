import {expect,it} from "vitest";
import {compareOrders,snapshot,providerIndex,phoneCheck} from "@/lib/month-check";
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
