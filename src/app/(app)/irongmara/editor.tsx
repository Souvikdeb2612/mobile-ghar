"use client";
import {useState,useEffect} from "react";
import {seriesStatus} from "./series";
import {findParty} from "./party";
import {searchPhones,type PhoneOption} from "@/lib/billing-stock";
import Link from "next/link";
import {Input,Label,NativeSelect,Textarea} from "@/components/ui/input";
import {Button} from "@/components/ui/button";
import {formatPaise,paiseToInput,parseRupeesToPaise} from "@/lib/money";
import {draftTax,type DraftFields} from "@/lib/irongmara";

export default function Editor({stock,id,revision,initial:d,today,save}:{stock:{phones:PhoneOption[];id?:number;day?:string;issue:boolean};id:string;revision:number;initial?:DraftFields;today:string;save:(f:FormData)=>Promise<void>}) {
 const [branch,changeBranch]=useState(d?(d.branch??"Irongmara"):"");
 const [preview,setPreview]=useState(false);
 const [v,set]=useState({brand:d?.brand??"",serial:d?.serial??"",reference:d?.reference??"",gstin:d?.gstin??"",rate:d?.rate??"",supply:d?.supply??"",state:d?.state??"",pin:d?.pin??"",name:d?.name??"",mobile:d?.mobile??"",address:d?.address??"",date:d?.date??today,hsn:d?.hsn??"",model:d?.model??"",imei:d?.imei??"",amount:d?paiseToInput(d.amount):"",discount:d?paiseToInput(d.discount):"",received:d?paiseToInput(d.received):"",payment:d?.payment??"",lender:d?.lender??"",notes:d?.notes??""});
 const [series,showSeries]=useState("");
 const date=v.date;
 useEffect(()=>{
   let active=true;
   async function refresh(){
     try{
       const label=await seriesStatus(branch,date);
       if(active) showSeries(label);
     }catch{if(active) showSeries("Sync unavailable · No number issued");}
   }
   if(!branch || !date) return;
   void refresh();
   const timer=setInterval(()=>{if(!document.hidden) void refresh();},60000);
   return ()=>{active=false;clearInterval(timer);};
 },[branch,date]);
 const [busy,setBusy]=useState(false);
 const [result,show]=useState<Awaited<ReturnType<typeof findParty>>|"error">();
 const [party,choose]=useState("");
 async function check() {
   setBusy(true);
   try {show(await findParty(v.mobile));} catch {show("error");} finally {setBusy(false);}
 }
 const bind=(key:keyof typeof v)=>({name:key,value:v[key],onChange:(e:{target:{value:string}})=>set({...v,[key]:e.target.value})});
 const price=parseRupeesToPaise(v.amount)??0, total=price-(parseRupeesToPaise(v.discount)??0),balance=total-(parseRupeesToPaise(v.received)??0);
 const [picking,pick]=useState(false);
 const selected=stock.phones.find(i=>i.name===v.model);
 const matches=picking?searchPhones(stock.phones,v.model):[];
 const tax=draftTax(total,v.rate,v.supply);
 const breakdown=tax?<dl className="grid grid-cols-2 gap-2 text-sm">{Object.entries(tax).map(([label,value])=><div key={label}><dt>{label.toUpperCase()}</dt><dd>{formatPaise(value)}</dd></div>)}</dl>:<p>Choose GST rate and supply type for the tax estimate.</p>;
 const invalid=balance<0 || total<=0;
 const money={type:"number",min:"0",step:"0.01",placeholder:"0.00"};
 return <form onInvalidCapture={()=>setPreview(false)} action={save} className="panel overflow-hidden">
   <div className="flex flex-wrap items-center justify-between gap-3 border-b bg-muted/40 p-4">
    <div><h2 className="font-semibold">Sales invoice · Draft</h2><p className="text-xs text-muted-foreground">No tax invoice, stock movement or Tally posting</p></div>
    <div className="flex items-center gap-3">{d&&<Link href="/irongmara">Cancel</Link>}
    <Button type="button" variant="outline" onClick={()=>setPreview(!preview)}>{preview?"Edit":"Preview"}</Button>
    <Button disabled={!branch || !selected || invalid || !party || busy} type="submit">Save draft</Button></div>
   </div>
   <input type="hidden" name="id" value={id}/><input type="hidden" name="revision" value={revision}/>
   <input type="hidden" name="branch" value={branch}/>
   <div className="flex flex-wrap items-center gap-2 border-b p-4">
     <strong className="mr-2">{d?"Branch":"Choose branch"}</strong>
     {["Silchar","Irongmara"].map(b=><Button key={b} type="button" aria-pressed={branch===b}
       disabled={!!d && branch!==b} variant={branch===b?"default":"outline"}
       onClick={()=>{if(branch!==b){showSeries("");changeBranch(b);}}}>{b}</Button>)}
     <span className="text-sm" role="status">{branch?(series||"Checking synced bills…"):""}</span>
   </div>
   <div hidden={preview} className="divide-y">
    <div className="grid md:grid-cols-[3fr_2fr]">
      <div className="grid gap-3 p-4 sm:grid-cols-2">
        <h3 className="font-semibold sm:col-span-2">Party A/c · Bill to</h3>
        <input type="hidden" name="party" value={party}/>
        <Label>Mobile<Input name="mobile" type="tel" required readOnly={busy} value={v.mobile}
          onChange={e=>{set({...v,mobile:e.target.value,name:"",address:"",state:"",pin:"",gstin:"",supply:"",reference:""});show(undefined);choose("");}}/></Label>
        <Button className="self-end" type="button" variant="outline" disabled={busy || !v.mobile || !!party} onClick={check}>{busy?"Checking…":party?"Party selected":"Find party"}</Button>
        <div role="status" className="sm:col-span-2 text-sm">
          {!result && "Check the mobile number before saving. Only the draft will change."}
          {result==="error" && "Lookup failed. Try again."}
          {result && result!=="error" && <>
            {result.kind==="invalid" && "Enter a valid Indian mobile number."}
            {result.kind==="review" && "Shared, alternate or archived number. Check Customers before continuing."}
            {result.kind==="existing" && (!party ?
              <Button type="button" onClick={()=>{choose(String(result.id));set({...v,name:result.name||v.name,address:d?.mobile===v.mobile?v.address:result.address});}}>Use existing party · {result.name||v.mobile}</Button> : "Existing customer · Changes stay in this draft.")}
            {result.kind==="new" && (!party ?
              <Button type="button" onClick={()=>choose("new")}>+ New party · Draft only</Button> : "Proposed ledger · Sundry Debtors · Verify in Tally before posting")}
          </>}
        </div>
        <label className="col-span-full text-sm"><input key={v.mobile+":"+v.imei+":"+v.date} disabled={!party} type="checkbox" name="billingOffers" /> Customer agreed to receive Mobile Ghar offers and festive greetings on WhatsApp (optional, separate from EMI). Confirm again when editing a draft. Applies only after matching the bill.</label>
        <Label>Customer name<Input {...bind("name")} readOnly={!party || !!(result && result!=="error" && result.kind==="existing" && result.name.trim())} maxLength={150} required/></Label>

        <Label className="sm:col-span-2">Address<Input {...bind("address")} readOnly={!party} maxLength={500}/></Label>
        <Label>State / UT<Input {...bind("state")} readOnly={!party} maxLength={80}/></Label>
        <Label>Buyer GSTIN (if registered)<Input {...bind("gstin")} maxLength={15}/></Label>
        <Label>PIN code<Input {...bind("pin")} readOnly={!party} inputMode="numeric" pattern="[1-9][0-9]{5}" maxLength={6}/></Label>
      </div>
      <div className="space-y-3 border-t p-4 md:border-t-0 md:border-l"><h3 className="font-semibold">Invoice details</h3>
        <Label>Bill series<Input value={branch==="Silchar"?"MG/SIL/":branch==="Irongmara"?"MG/IR/":"Choose branch above"} readOnly/></Label>
        <p className="text-xs text-muted-foreground">No bill number reserved. Synced data can lag behind Tally.</p>
        <Label>Draft date<Input type="date" {...bind("date")} onChange={e=>{showSeries("");bind("date").onChange(e);}} required/></Label>
      </div>
    </div>
    <div className="bg-muted/25 p-4"><h3 className="mb-3 font-semibold">Phone · Qty 1</h3>
      <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-[2fr_1.5fr_1fr_1fr_1fr]">
       <div className="min-w-0">
        <input type="hidden" name="source" value={stock.id??""}/>
        <Label>Model and variant<Input {...bind("model")} autoComplete="off" placeholder="Search brand or model" required maxLength={500}
          onFocus={()=>pick(true)} onChange={e=>{set({...v,model:e.target.value});pick(true);}}
          onKeyDown={e=>{
            if(e.key==="Escape") pick(false);
            if(e.key==="Enter"){e.preventDefault();if(matches.length===1){set({...v,model:matches[0]!.name});pick(false);}}
          }}/></Label>
        <p className="text-xs mt-1 text-muted-foreground">{stock.day?"Silchar stock · "+stock.day:"No synced stock"}{stock.issue||stock.day!==today?" · Check latest stock":""}</p>
        {selected && <p role="status" className="text-sm font-medium">Selected · {/demo/i.test(selected.name)&&"DEMO · Check device · "}{selected.qty} in stock</p>}
        {picking && !selected && <div className="mt-1 max-h-56 overflow-auto rounded-lg border bg-card divide-y">
          {!matches.length && <p className="p-3 text-sm">No available phone found. Check spelling or stock sync.</p>}
          {matches.slice(0,60).map(i=><button type="button" key={i.name} className="block w-full p-3 text-left text-sm hover:bg-accent focus:bg-accent" onClick={()=>{set({...v,model:i.name});pick(false);}}>
            {/demo/i.test(i.name)&&<span className="bg-amber-100 text-amber-950 px-1 rounded">DEMO</span>} <strong>{i.name}</strong><br/>{i.group} · {i.qty} in stock
          </button>)}
          {matches.length>60 && <p className="p-2 text-xs">Showing 60 of {matches.length}. Type more to narrow results.</p>}
        </div>}
        {!picking && !selected && v.model && <p role="alert">Select a model from stock.</p>}
       </div>
       <Label>Brand<Input {...bind("brand")} maxLength={100}/></Label>
       <Label>Serial number<Input {...bind("serial")} maxLength={100}/></Label>
       <Label>Place of supply<NativeSelect {...bind("supply")}><option value="">Confirm supply</option><option value="local">Within Assam</option><option value="inter">Interstate</option></NativeSelect></Label>
       <Label>GST rate (%)<Input {...money} max="99.99" {...bind("rate")}/></Label>
       <Label>IMEI 1<Input {...bind("imei")} required inputMode="numeric" pattern="[0-9]{15}" maxLength={15}/></Label>
       <Label>HSN<Input {...bind("hsn")} inputMode="numeric" maxLength={8} pattern="[0-9]{4}([0-9]{2}){0,2}"/></Label>
       <Label>₹ incl. GST<Input {...money} {...bind("amount")} min="0.01" required/></Label>
       <Label>Discount ₹<Input {...money} {...bind("discount")}/></Label>
      </div>
    </div>
    <div className="grid md:grid-cols-[3fr_2fr]">
      <div className="space-y-3 p-4"><Label>Notes & terms<Textarea {...bind("notes")} maxLength={500} rows={4}/></Label>
       <div className="grid gap-3 sm:grid-cols-2"><Label>Payment<NativeSelect {...bind("payment")} required><option value="">Select payment</option>{["Cash","UPI","Finance"].map(x=><option key={x}>{x}</option>)}</NativeSelect></Label>
       {v.payment==="Finance"&&<Label>Finance reference<Input {...bind("reference")} maxLength={120}/></Label>}
       {v.payment==="Finance"&&<Label>Lender<Input {...bind("lender")} required maxLength={100}/></Label>}</div>
      </div>
      <div className="space-y-3 bg-accent/50 p-4">
        <div className="flex justify-between text-lg font-semibold">Total <span>{formatPaise(total)}</span></div>
        {breakdown}<Label>Received ₹<Input {...money} {...bind("received")}/></Label>
        <div className="flex justify-between font-medium">Balance <span>{formatPaise(balance)}</span></div>
        {invalid&&v.amount&&<p role="alert">Check price, discount and amount received.</p>}
      </div>
    </div>
   </div>
   {preview&&<article className="mg-print space-y-4 p-6"><style>{`@media print{body *{visibility:hidden}.mg-print,.mg-print *{visibility:visible}.mg-print{position:absolute;inset:0 auto auto 0;width:100%}.mg-print button{display:none}}`}</style><button type="button" className="text-primary font-semibold" onClick={()=>window.print()}>Print draft</button>
     <h3 className="font-semibold">MOBILE GHAR · {branch||"Choose branch"} · Draft · {v.date} · Not a tax invoice</h3>
     <p>{v.name} · {v.mobile}<br/>{v.address} {v.state} {v.pin}</p>
     <p>1 × {v.brand} {v.model} · Serial {v.serial||"—"} · IMEI {v.imei} · HSN {v.hsn||"—"}</p>
     <p>{formatPaise(price)} less {formatPaise(price-total)} discount</p>
     <p className="border-t pt-4 font-semibold">Total {formatPaise(total)} · Received {formatPaise(total-balance)} · Balance {formatPaise(balance)}</p>
     <p>Buyer GSTIN {v.gstin||"—"} · {v.supply==="local"?"Within Assam":v.supply==="inter"?"Interstate":"Supply pending"} · GST {v.rate||"—"}%</p>{breakdown}
     <p>{v.payment==="Finance"&&v.reference} {v.payment} {v.payment==="Finance"&&v.lender}</p><p className="whitespace-pre-wrap">{v.notes}</p>
   </article>}
 </form>;
}
