import {expect,it} from "vitest";
import {snapshot,providerIndex,phoneCheck} from "@/lib/month-check";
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
