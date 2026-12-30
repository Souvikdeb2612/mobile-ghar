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
  return {name,model,address,mobile,imei,amount,payment,lender,discount,received,notes,hsn,date};
}
export type DraftFields = NonNullable<ReturnType<typeof draftFields>>;
