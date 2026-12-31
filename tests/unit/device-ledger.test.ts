import {it,expect} from "vitest";
import {draftTax} from "@/lib/irongmara";
import {destination,location,saleBranch} from "@/lib/device-ledger";
import {reminderDates} from "@/care/reminder-dates.mjs";
import {luhnCheckDigit} from "@/lib/imei";
const stem="12345678901234";
const d={imei:stem+luhnCheckDigit(stem),sourceCount:1,units:1,day:"2025-01-04",model:"Demo",invoice:"P-1",sold:false,bill:null,revision:0,last:null,returned:false};
it("counts one phone only with clear evidence",()=>{
 expect(location(d)).toBe("Silchar");
 expect(location({...d,sourceCount:2})).toBe("Review");
 expect(location({...d,units:0})).toBe("Review");
 expect(destination({...d,sold:true},"Transfer","Irongmara")).toBeNull();
 expect(destination(d,"Transfer","Silchar")).toBeNull();
 expect(destination(d,"Transfer","Irongmara")).toBe("Irongmara");
 expect(destination({...d,bill:"example"},"Return","Silchar")).toBe("Silchar");
 expect(destination({...d,last:"Removed"},"Restore","Silchar")).toBe("Silchar");
 expect(saleBranch("mg/ir/0001")).toBe("Irongmara");
 expect(saleBranch("MG/SIL/8")).toBe("Silchar");
 expect(saleBranch("unknown")).toBe("Unassigned");
});
it("splits tax after discount without losing paise",()=>{
 expect(draftTax(11800,"18","local")).toEqual({taxable:10000,cgst:900,sgst:900,igst:0});
 expect(draftTax(11800,"18","inter")?.igst).toBe(1800);
 for(const rate of ["0","5","12","18","28"]){
  const x=draftTax(3799999,rate,"local")!;
  expect(x.taxable+x.cgst+x.sgst).toBe(3799999);
 }
 expect(draftTax(100,"","local")).toBeNull();
 expect(draftTax(100,"18","")).toBeNull();
});
it("covers year rollover, February clamp and leap years",()=>{
 expect(reminderDates("2027-01",2).map(e=>e.date)).toEqual(["2026-12-30","2026-12-31","2027-01-02","2027-01-05"]);
 expect(reminderDates("2028-02",31)[2]?.date).toBe("2028-02-29");
 expect(reminderDates("2027-02",31)[2]?.date).toBe("2027-02-28");
});
it("quarantines uncovered purchases and inventory disagreements",()=>{
 expect(location({...d,earlier:true})).toBe("Opening check");
 expect(destination({...d,earlier:true},"Verify opening","Irongmara")).toBe("Irongmara");
 expect(location({...d,mismatch:true})).toBe("Stock check");
 expect(destination({...d,mismatch:true},"Transfer","Irongmara")).toBeNull();
 expect(location({...d,mismatch:true,sold:true})).toBe("Sold");
});