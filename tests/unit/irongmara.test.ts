import { expect,it } from "vitest";
import { draftFields } from "@/lib/irongmara";
import { luhnCheckDigit } from "@/lib/imei";

function form() {
  const f=new FormData();
  const base="12345678901234";
  for(const [key,value] of Object.entries({date:"2026-12-31",name:"Demo",model:"Sample",mobile:"9876543210",amount:"12000.50",imei:base+luhnCheckDigit(base),payment:"Cash"})) f.set(key,value);
  return f;
}
it("stores paise and normalises phone",()=>expect(draftFields(form())).toMatchObject({amount:1200050,mobile:"+919876543210"}));
it("requires a lender for finance",()=>{
  const f=form();f.set("payment","Finance");expect(draftFields(f)).toBeNull();
  f.set("lender","Demo lender");expect(draftFields(f)?.lender).toBe("Demo lender");
});
it.each(["mobile","name","model","payment","amount","imei"])("rejects empty %s",key=>{
  const f=form();f.delete(key);expect(draftFields(f)).toBeNull();
});

it("rejects excess collection after discount",()=>{
 const f=form(); f.set("discount","100");f.set("received","12000");
 expect(draftFields(f)).toBeNull();
});
