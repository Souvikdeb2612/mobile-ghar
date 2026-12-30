import {expect,it} from "vitest";
import {parseMonthlyCounts} from "@/lib/do-summary";
const rows=Array.from({length:28},(_,i)=>"2027-02-"+String(i+1).padStart(2,"0")+",5,2,1").join("\n");
it("counts each day once",()=>expect(parseMonthlyCounts(rows)).toHaveLength(28));
it("rejects duplicate dates",()=>expect(()=>parseMonthlyCounts(rows.replace("-02-02","-02-01"))).toThrow());
it("rejects double counting",()=>expect(()=>parseMonthlyCounts(rows.replace("5,2,1","2,2,1"))).toThrow());
it("rejects missing days",()=>expect(()=>parseMonthlyCounts(rows.split("\n")[0]!)).toThrow());
