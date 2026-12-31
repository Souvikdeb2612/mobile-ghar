import {query} from "@/server/services/device-query";
import {processWebhook} from "@/server/whatsapp/webhook";
import {randomUUID} from "node:crypto";
import {expect,it} from "vitest";
import {freshDatabase} from "../support/db";
it("rejects concurrent moves at the same revision",async()=>{
 const t=await freshDatabase();
 try{
 const insert=()=>t.db.$client.query("INSERT INTO device_moves(id,imei,revision,destination,action,reason,actor) VALUES($1,'123456789012347',1,'Irongmara','Transfer','fixture',$2) ON CONFLICT DO NOTHING RETURNING id",[randomUUID(),t.admin.id]);
 expect((await Promise.all([insert(),insert()])).flatMap(x=>x.rows)).toHaveLength(1);
 }finally{await t.close()}
});
it("keeps the strongest delivery status across duplicate and out-of-order callbacks",async()=>{
 const t=await freshDatabase();
 try{
 for(const status of ["sent","failed","sent","delivered","read","failed","read"]){
 await processWebhook(t.db,{object:"whatsapp_business_account",entry:[{changes:[{field:"messages",value:{statuses:[{id:"wamid.fixture",status,timestamp:"1750000000"}]}}]}]});
 }
 expect((await t.db.$client.query("SELECT status FROM meta_delivery_receipts")).rows).toEqual([{status:"read"}]);
 }finally{await t.close()}
});
it("derives a device from a supplier voucher and reflects a branch transfer without changing Tally",async()=>{
 const t=await freshDatabase();
 try{
 const db=t.db.$client;
 const src=(await db.query("INSERT INTO tally_sources(company,start_date,purchase_start_date,token_hash) VALUES('MOBILE GHAR','2025-01-01','2025-01-01','fixture') RETURNING id")).rows[0].id;
 const items=JSON.stringify([{name:"Demo",quantity:1,imeis:["123456789012347"]}]);
 await db.query("INSERT INTO tally_supplier_vouchers(source_id,guid,revision,digest,voucher_no,voucher_date,supplier,items,status) VALUES($1,'sample',1,'demo','B1','2025-01-01','Example',$2,'saved')",[src,items]);
 expect((await db.query(query,[null])).rows).toMatchObject([{model:"Demo",sold:false,revision:0,units:1}]);
 await db.query("INSERT INTO device_moves(id,imei,revision,destination,action,reason,actor) VALUES($1,'123456789012347',1,'Irongmara','Transfer','fixture',$2)",[randomUUID(),t.admin.id]);
 expect((await db.query(query,["123456789012347"])).rows[0]).toMatchObject({last:"Irongmara",revision:1});
 }finally{await t.close()}
});