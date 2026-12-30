export function firstEMI(day) {
  const [y, m, d] = day.split("-").map(Number);
  return new Date(Date.UTC(y, m + (d >= 24 ? 1 : 0), 1))
    .toISOString()
    .slice(0, 7);
}
export function parseOrder(mail) {
  if (
    mail.from?.trim().toLowerCase() !== "noreply@bajajfinserv.in" ||
    !/^Delivery Order(?: Modified)?$/i.test(mail.subject?.trim()) ||
    !Number.isSafeInteger(+mail.at) ||
    +mail.at < 1e12
  )
    return null;
  const s = String(mail.body)
    .replace(/<style[^>]*>[\s\S]*?<\/style>/gi, "")
    .replace(/<[^>]*>/g, " ")
    .replace(/&nbsp;|&#160;/gi, " ")
    .replace(/&amp;/gi, "&")
    .replace(/\s+/g, " ")
    .trim();
  const get = (r) => s.match(r)?.[1]?.trim() || "";
  const branch = get(
    /MOBILE GHAR\s*#\s*(Silchar|Irongmara)(?=\s|#|$)/i,
  ).toLowerCase();
  const name = get(
    /loan application of\s+(?:Mr\/Miss\/Mrs|Mr|Miss|Mrs|Ms)\.?\s+(.{2,149}?)\s+has been approved/i,
  );
  const phone = get(/Mobile Number\s*:\s*(?:\+?91[- ]?)?([6-9]\d{9})\b/i);
  const model = get(/\bModel\s*:?\s+(.{1,149}?)\s+(?:EAN Number|Scheme Code)/i);
  const doId = get(/\bDO ID\s*:\s*([\w-]+)/i),
    customerId = get(/Customer ID\s*:\s*([\w-]+)/i),
    dealId = get(/ATOS Deal ID\s*:\s*([\w-]*\d[\w-]*)/i);
  const d = s.match(/\bDate:\s*(\d{2})[/-](\d{2})[/-](\d{4})/i);
  const t = s.match(
    /Scheme Code\s*\(GT\/AE\)[^()]{0,90}\(\s*(\d+)\s*\/\s*(\d+)\s*\)/i,
  );
  const term = t ? +t[1] - +t[2] : 0;
  const money = (r) => get(r).replaceAll(",", "");
  const emi = money(/\bP\s+Total EMI\s*:?\s*(?:₹|Rs\.?)?\s*([\d,.]+)/i);
  const down = money(/\bZ\s+Total Deductions\s*:?\s*(?:₹|Rs\.?)?\s*([\d,.]+)/i);
  const amount = money(
    /\bAA\s+Net Disbursement\s*:?\s*(?:₹|Rs\.?)?\s*([\d,.]+)/i,
  );
  if (
    !/^B[0-9]+$/i.test(doId) ||
    !/^A[0-9]+$/i.test(customerId) ||
    !branch ||
    !name ||
    !phone ||
    !model ||
    !doId ||
    !customerId ||
    !d ||
    term < 1 ||
    term > 120 ||
    ![emi, down, amount].every((n) => /^\d{1,9}(\.\d{1,2})?$/.test(n)) ||
    +emi <= 0 ||
    +amount <= 0
  )
    return null;
  const doDate = d[3] + "-" + d[2] + "-" + d[1];
  if (
    !Number.isFinite(Date.parse(doDate)) ||
    new Date(doDate).toISOString().slice(0, 10) !== doDate
  )
    return null;
  const first = firstEMI(doDate);
  return {
    name,
    phone,
    model,
    branch: branch === "silchar" ? "Silchar" : "Irongmara",
    bank: "Bajaj Finance",
    doDate,
    doId,
    customerId,
    dealId,
    first,
    emi,
    term: String(term),
    amount,
    down,
    doAt: +mail.at,
  };
}
const norm = (s) =>
  String(s || "")
    .normalize("NFKC")
    .toLowerCase()
    .replace(/^(mr|mrs|miss|ms|sri|shri)[. ]+/, "")
    .replace(/[^\p{L}\p{N}]/gu, "");
function near(a, b) {
  if (a === b) return !!a;
  if (Math.min(a.length, b.length) < 6 || Math.abs(a.length - b.length) > 1)
    return false;
  for (let i = 0; i < Math.max(a.length, b.length); i++) {
    if (a[i] !== b[i])
      return (
        a.slice(i + Number(a.length >= b.length)) ===
        b.slice(i + Number(b.length >= a.length))
      );
  }
  return false;
}
function compatible(a, b) {
  const x = norm(a),
    y = norm(b);
  const brands = [
    "oppo",
    "vivo",
    "samsung",
    "iphone",
    "realme",
    "motorola",
    "oneplus",
    "redmi",
    "poco",
    "honor",
    "nothing",
    "infinix",
    "tecno",
  ];
  const brand = (v) => brands.find((k) => v.includes(k));
  return !brand(x) || !brand(y) || brand(x) === brand(y);
}
export function choose(o, rows) {
  const pool = rows.filter((x) => x.branch === o.branch);
  const seen = pool.filter(
    (x) => x.doId === o.doId || (o.dealId && x.dealId === o.dealId),
  );
  if (seen.length)
    return seen.length === 1 && seen[0].customerId === o.customerId
      ? { row: seen[0], via: "revision" }
      : { via: "review" };
  const same = pool.filter((x) => x.phone === o.phone);
  const candidates = same.length
    ? same
    : pool.filter((x) => near(norm(o.name), norm(x.name)));
  if (!candidates.length) return { via: "none" };
  const valid = candidates.filter((x) => {
    const days = (Date.parse(x.bill_date) - Date.parse(o.doDate)) / 86400000;
    const exact = norm(x.name) === norm(o.name);
    if (
      /\b(?:acces{1,2}ories|adapter|adopter|charger|cable|cover|tempered|protector)\b/i.test(
        x.model,
      )
    )
      return false;
    if (
      x.doId ||
      (x.bank && x.bank !== o.bank) ||
      (x.phone && x.phone !== o.phone) ||
      !compatible(x.model, o.model)
    )
      return false;
    if (!Number.isFinite(days) || days < -1 || days > 10) return false;
    if (same.length) return !x.name || near(norm(x.name), norm(o.name));
    if (exact) return days >= -1 && days <= 7;
    return (
      Math.abs(days) <= 1 &&
      (x.bank === o.bank ||
        norm(o.model)
          .match(/[a-z]{2}\d{4}/g)
          ?.some((k) => norm(x.model).includes(k)))
    );
  });
  return valid.length === 1
    ? {
        row: valid[0],
        via: same.length
          ? "phone"
          : norm(valid[0].name) === norm(o.name)
            ? "name"
            : "near",
      }
    : { via: "review" };
}
