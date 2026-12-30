import { expect,it } from "vitest";
import { draftFields } from "@/lib/irongmara";
import { luhnCheckDigit } from "@/lib/imei";

function form() {
  const f=new FormData();
  const base="12345678901234";
  for(const [key,value] of Object.entries({branch:"Irongmara",date:"2026-12-31",name:"Demo",model:"Sample",mobile:"9876543210",amount:"12000.50",imei:base+luhnCheckDigit(base),payment:"Cash"})) f.set(key,value);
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

import { identifyParty } from "@/lib/irongmara";
it("offers a draft party only for an unknown number and hides ambiguous data",()=>{
 const mobile="+919876543210", row={id:7,mobile,name:"Example",address:"Demo",archived_at:null};
 expect(identifyParty(mobile,[])).toEqual({kind:"new"});
 expect(identifyParty(mobile,[row])).toEqual({kind:"existing",id:7,name:"Example",address:"Demo"});
 for(const rows of [[row,row],[{...row,archived_at:new Date()}],[{...row,mobile:"+919876543211"}]])
   expect(identifyParty(mobile,rows)).toEqual({kind:"review"});
});
it("checks optional mailing fields",()=>{
 const f=form(); f.set("state","Assam"); f.set("pin","788001");
 expect(draftFields(f)).toMatchObject({state:"Assam",pin:"788001"});
 f.set("pin","012345"); expect(draftFields(f)).toBeNull();
});
it.each(["Silchar","Irongmara"])("records %s without issuing a bill number",branch=>{
 const f=form(); f.set("branch",branch);f.set("billNo","MG/SIL/1234");
 const draft=draftFields(f);expect(draft?.branch).toBe(branch);
 expect(draft).not.toHaveProperty("billNo");
});
it.each(["","Other"])("requires an explicit valid branch %s",branch=>{
 const f=form();f.set("branch",branch);expect(draftFields(f)).toBeNull();
});
