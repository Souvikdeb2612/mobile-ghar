import {test} from 'node:test';
import assert from 'node:assert/strict';
import {processCare} from '../../src/server/care/engine/process.mjs';
const branches={Silchar:'919000000001',Irongmara:'919000000002'};
const row={id:"fixture",phone:"9000000003",consent:true,closed:false,branch:"Silchar",first:"2027-01",term:3,day:2,lang:"English",model:"Demo",emi:2000,name:"Example",bank:"Demo",log:{"2027-01":{sent:"2026-12-30"}},jobs:{}};
async function run(patch={},time='2027-01-01T05:00Z',data={}){
 const record={...row,...patch};
 const input={op:'desk',branches,direct:true,data:{action:'queue',from:branches.Irongmara,approved:['mobile_ghar_emi_first_v2:en_US','mobile_ghar_emi_final_v2:en_US','mobile_ghar_emi_reminder:en_US'],...data}};
 return processCare([{id:row.id,kind:'cases',record,version:1}],input,new Date(time));
}
test("recovery uses tomorrow and the original reservation once",async()=>{
 const claim={action:'claim',phone:'91'+row.phone,key:'fixture:2027-01:final'};
 const first=await run({},undefined,claim);
 assert.equal(first.reply.name,'mobile_ghar_emi_final_v2');
 assert.equal(first.reply.params[3],'02 January 2027');
 assert.ok((await run(JSON.parse(first.writes[0].record),undefined,claim)).reply.skip);
 for(const patch of [{consent:false},{closed:true},{branch:'Irongmara'},{first:'2027-02'},{log:{'2027-01':{status:'Paid · self-reported'}}},{log:{'2027-01':{reason:'STOP'}}}])assert.equal((await run(patch)).reply.due.length,0);
 assert.equal((await run({},'2027-01-01T12:30Z')).reply.due.length,0);
 assert.equal((await run({},'2027-02-01T05:00Z')).reply.due.length,0);
 assert.deepEqual((await run({},'2027-01-02T05:00Z')).reply.due,['fixture:2027-01:due']);
});
test("no automatic replay except explicitly rejected transient jobs",async()=>{
 const key='fixture:2027-01:due',phone='91'+row.phone;
 const job={phone,month:'2027-01',at:'2027-01-02T04:31Z',result:'failed',code:130429,nextTry:'2027-01-02T04:46Z'};
 const retry=async(change={},time='2027-01-02T05:00Z')=>run({jobs:{[key]:{...job,...change}}},time,{action:'claim',key,phone});
 for(const patch of [{retries:3},{code:80008},{code:100},{result:'unknown'},{result:'reserved'},{result:'accepted'},{id:'wamid.fake'}])assert.ok((await retry(patch)).reply.skip);
 assert.ok((await retry({},'2027-01-02T04:45Z')).reply.skip);
 const r=await retry();
 assert.equal(JSON.parse(r.writes[0].record).jobs[key].retries,1);
 assert.equal((await run({log:{'2027-01':{status:'Paid'}}},'2027-01-02T05:00Z')).reply.due.length,0);
});
