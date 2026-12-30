"use client";
import {useState} from "react";
import Link from "next/link";
import {Input,Label,NativeSelect,Textarea} from "@/components/ui/input";
import {Button} from "@/components/ui/button";
import {formatPaise,paiseToInput,parseRupeesToPaise} from "@/lib/money";
import type {DraftFields} from "@/lib/irongmara";

export default function Editor({id,revision,initial:d,today,save}:{id:string;revision:number;initial?:DraftFields;today:string;save:(f:FormData)=>Promise<void>}) {
 const [preview,setPreview]=useState(false);
 const [v,set]=useState({name:d?.name??"",mobile:d?.mobile??"",address:d?.address??"",date:d?.date??today,hsn:d?.hsn??"",model:d?.model??"",imei:d?.imei??"",amount:d?paiseToInput(d.amount):"",discount:d?paiseToInput(d.discount):"",received:d?paiseToInput(d.received):"",payment:d?.payment??"",lender:d?.lender??"",notes:d?.notes??""});
 const bind=(key:keyof typeof v)=>({name:key,value:v[key],onChange:(e:{target:{value:string}})=>set({...v,[key]:e.target.value})});
 const price=parseRupeesToPaise(v.amount)??0, total=price-(parseRupeesToPaise(v.discount)??0),balance=total-(parseRupeesToPaise(v.received)??0);
 const invalid=balance<0 || total<=0;
 const money={type:"number",min:"0",step:"0.01",placeholder:"0.00"};
 return <form onInvalidCapture={()=>setPreview(false)} action={save} className="panel overflow-hidden">
   <div className="flex flex-wrap items-center justify-between gap-3 border-b bg-muted/40 p-4">
    <div><h2 className="font-semibold">Sales invoice · Draft</h2><p className="text-xs text-muted-foreground">No tax invoice, stock movement or Tally posting</p></div>
    <div className="flex items-center gap-3">{d&&<Link href="/irongmara">Cancel</Link>}
    <Button type="button" variant="outline" onClick={()=>setPreview(!preview)}>{preview?"Edit":"Preview"}</Button>
    <Button disabled={invalid} type="submit">Save draft</Button></div>
   </div>
   <input type="hidden" name="id" value={id}/><input type="hidden" name="revision" value={revision}/>
   <div hidden={preview} className="divide-y">
    <div className="grid md:grid-cols-[3fr_2fr]">
      <div className="grid gap-3 p-4 sm:grid-cols-2">
        <h3 className="font-semibold sm:col-span-2">Bill to</h3>
        <Label>Customer name<Input {...bind("name")} maxLength={150} required/></Label>
        <Label>Mobile<Input {...bind("mobile")} type="tel" required/></Label>
        <Label className="sm:col-span-2">Address<Input {...bind("address")} maxLength={500}/></Label>
      </div>
      <div className="space-y-3 border-t p-4 md:border-t-0 md:border-l"><h3 className="font-semibold">Invoice details</h3>
        <Label>Series starts at<Input value="MG/IR/0001" readOnly/></Label>
        <Label>Draft date<Input type="date" {...bind("date")} required/></Label>
      </div>
    </div>
    <div className="bg-muted/25 p-4"><h3 className="mb-3 font-semibold">Phone · Qty 1</h3>
      <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-[2fr_1.5fr_1fr_1fr_1fr]">
       <Label>Model and variant<Input {...bind("model")} required maxLength={500}/></Label>
       <Label>IMEI 1<Input {...bind("imei")} required inputMode="numeric" pattern="[0-9]{15}" maxLength={15}/></Label>
       <Label>HSN<Input {...bind("hsn")} inputMode="numeric" maxLength={8} pattern="[0-9]{4}([0-9]{2}){0,2}"/></Label>
       <Label>₹ incl. GST<Input {...money} {...bind("amount")} min="0.01" required/></Label>
       <Label>Discount ₹<Input {...money} {...bind("discount")}/></Label>
      </div>
    </div>
    <div className="grid md:grid-cols-[3fr_2fr]">
      <div className="space-y-3 p-4"><Label>Notes & terms<Textarea {...bind("notes")} maxLength={500} rows={4}/></Label>
       <div className="grid gap-3 sm:grid-cols-2"><Label>Payment<NativeSelect {...bind("payment")} required><option value="">Select payment</option>{["Cash","UPI","Finance"].map(x=><option key={x}>{x}</option>)}</NativeSelect></Label>
       {v.payment==="Finance"&&<Label>Lender<Input {...bind("lender")} required maxLength={100}/></Label>}</div>
      </div>
      <div className="space-y-3 bg-accent/50 p-4">
        <div className="flex justify-between text-lg font-semibold">Total <span>{formatPaise(total)}</span></div>
        <Label>Received ₹<Input {...money} {...bind("received")}/></Label>
        <div className="flex justify-between font-medium">Balance <span>{formatPaise(balance)}</span></div>
        {invalid&&v.amount&&<p role="alert">Check price, discount and amount received.</p>}
      </div>
    </div>
   </div>
   {preview&&<article className="space-y-4 p-6">
     <h3 className="font-semibold">Draft · {v.date} · Not a tax invoice</h3>
     <p>{v.name} · {v.mobile}<br/>{v.address}</p>
     <p>1 × {v.model} · IMEI {v.imei} · HSN {v.hsn||"—"}</p>
     <p>{formatPaise(price)} less {formatPaise(price-total)} discount</p>
     <p className="border-t pt-4 font-semibold">Total {formatPaise(total)} · Received {formatPaise(total-balance)} · Balance {formatPaise(balance)}</p>
     <p>{v.payment} {v.payment==="Finance"&&v.lender}</p><p className="whitespace-pre-wrap">{v.notes}</p>
   </article>}
 </form>;
}
