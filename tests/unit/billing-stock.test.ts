import {expect,it} from "vitest";
import {availablePhones,searchPhones} from "@/lib/billing-stock";
const phone={name:"C-75 8/128 Blue",group:"REALME",qty:2,value:999};
it("only exposes available handsets without purchase values",()=>{
 expect(availablePhones([phone,{...phone,qty:-2},{...phone,qty:0},{...phone,name:"Realme Charger"},{...phone,name:"Realme LCD"}])).toEqual([{name:phone.name,group:phone.group,qty:2}]);
});
it("matches brand, model, memory and colour without changing Tally spelling",()=>{
 for(const q of ["realme","Real me C75","128 blue","8/128"]) expect(searchPhones([phone],q)[0]?.name).toBe(phone.name);
 expect(searchPhones([phone],"Samsung")).toEqual([]);
});
