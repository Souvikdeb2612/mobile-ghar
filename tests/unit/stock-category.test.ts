import {it,expect} from "vitest";
import {stockCategory,stockVisible} from "@/lib/stock-category";

it.each([
 ["Accesories","PIXEL 11 PRO","accessories"],
 ["IPHONE","MW493ZM/A USB-C 60W Charge Cable","accessories"],
 ["SAMSUNG","SM-R420NZKA (BUDS3 FE)","accessories"],
 ["Primary","R890NZSA(WATCH4 CLASSIC BT 4)","accessories"],
 ["OPPO","Oppo Enco X4","accessories"],
 ["Powerbank 2","PRB-044","accessories"],
 ["REALME","RM Pad 3 5G","other"],
 ["Primary","Printing & Stationery","other"],
 ["Primary","A10400255 PHONE 3a LITE 8/128BLACK","phones"],
 ["Primary","HMD 101 4G","phones"],
 ["NOKIA","100 SS HMD GREY","phones"],
 ["GOOGLE","GLSP500086 PIXEL 11PRO","phones"],
 ["Primary","Unknown","other"],
])("%s %s", (group,name,category)=>expect(stockCategory({group,name})).toBe(category));

it("keeps parts and corrections outside available phone stock",()=>{
 const item={group:"Samsung",name:"Galaxy A55 charging port",qty:2};
 expect(stockVisible(item,"parts")).toBe(true);
 expect(stockVisible(item,"phones")).toBe(false);
 expect(stockVisible({...item,qty:0},"all")).toBe(false);
 expect(stockVisible({...item,qty:-1},"parts")).toBe(false);
 expect(stockVisible({...item,qty:-1},"negative")).toBe(true);
});
