import { isPlainDate } from "./dates";
import { isValidImei, normaliseImei } from "./imei";
import { normaliseMobile } from "./phone";
import { parseRupeesToPaise } from "./money";

export function draftFields(form: FormData) {
  const get = (key:string) => String(form.get(key) ?? "").trim();
  const name=get("name"), model=get("model"), address=get("address");
  const mobile=normaliseMobile(get("mobile")), imei=normaliseImei(get("imei"));
  const amount=parseRupeesToPaise(get("amount")), payment=get("payment");
  const lender=payment==="Finance" ? get("lender") : "";
  if (!name || name.length>150 || !mobile || !model || model.length>500 || address.length>500 ||
      !isValidImei(imei) || /^0+$/.test(imei) || !amount || amount>2147483647 ||
      !["Cash","UPI","Finance"].includes(payment) || (payment==="Finance" && !lender) || lender.length>100) return null;
  const discount=parseRupeesToPaise(get("discount")||"0"), received=parseRupeesToPaise(get("received")||"0");
  const notes=get("notes"), hsn=get("hsn"), date=get("date");
  if(discount===null || received===null || discount>=amount || received>amount-discount ||
     notes.length>500 || (hsn&&!/^(?:[0-9]{4}|[0-9]{6}|[0-9]{8})$/.test(hsn)) || !isPlainDate(date)) return null;
  const state=get("state"), pin=get("pin");
  if(state.length>80 || (pin && !/^[1-9][0-9]{5}$/.test(pin))) return null;
  const branch=get("branch");
  if(branch!=="Silchar" && branch!=="Irongmara") return null;
  return {branch,state,pin,name,model,address,mobile,imei,amount,payment,lender,discount,received,notes,hsn,date};
}
export type DraftFields = NonNullable<ReturnType<typeof draftFields>>;

type PartyRow = {id:number; name:string|null; mobile:string; address:string|null; archived_at:Date|null};
export function identifyParty(mobile:string, rows:PartyRow[]) {
  if (!rows.length) return {kind:"new" as const};
  const row=rows[0]!;
  if(rows.length!==1 || row.archived_at || row.mobile!==mobile) return {kind:"review" as const};
  return {kind:"existing" as const,id:row.id,name:row.name??"",address:row.address??""};
}
