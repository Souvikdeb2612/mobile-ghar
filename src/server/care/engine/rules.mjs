import { offsets } from "../../../care/reminder-dates.mjs";
export function rules(branchSenders, excluded) {
  const sender = branchSenders.Irongmara;
  const digits = (n) => String(n).replace(/\D/g, "");
  const templates = [
    [
      "reminder",
      "en_US",
      "Hello {{1}}, your {{2}} EMI of ₹{{3}} for {{4}} is due on {{5}}. Please keep sufficient balance in your account. If you need help, let Mobile Ghar know. Reply STOP to opt out.",
      ["Need help"],
    ],
    [
      "reminder",
      "bn",
      "নমস্কার {{1}}, আপনার {{2}} কিস্তি ₹{{3}}। ফোনের মডেল {{4}}, কিস্তির তারিখ {{5}}। অ্যাকাউন্টে পর্যাপ্ত টাকা রাখুন। সমস্যা হলে Mobile Ghar-কে জানান। বার্তা বন্ধ করতে STOP লিখুন।",
      ["সাহায্য চাই"],
    ],
    [
      "check",
      "en_US",
      "Hello {{1}}, have you paid the {{2}} EMI of ₹{{3}} for {{4}} due on {{5}}? Please let Mobile Ghar know. Reply STOP to opt out.",
      ["Yes", "No"],
    ],
    [
      "check",
      "bn",
      "নমস্কার {{1}}, আপনার {{2}} কিস্তি ₹{{3}}। ফোনের মডেল {{4}}, কিস্তির তারিখ {{5}}। কিস্তি কি দিয়েছেন? Mobile Ghar-কে জানান। বার্তা বন্ধ করতে STOP লিখুন।",
      ["হ্যাঁ", "না"],
    ],
  ].map(([kind, language, body, buttons]) => ({
    name: "mobile_ghar_emi_" + kind,
    language,
    body,
    buttons: buttons.map((text) => ({ text })),
    examples: ["Alex", "DMI Finance", "2500", "Galaxy A16", "05/01/2027"],
    category: "UTILITY",
  }));
  function plan(row, now, profile, approved, allowBackup = false, recoverFinal = false) {
    // Exclude the owner's original demonstration case from all scheduled sends.
    if (excluded.has(row.id)) return;
    if (
      digits(profile) !== branchSenders[row.branch] ||
      row.consent !== true ||
      row.closed ||
      !/^\d{10}$/.test(row.phone)
    )
      return;
    if (
      !row.model?.trim() ||
      /^(91)?[6-9]\d{9}$/.test(row.model.replace(/[\s()+.-]/g, "")) ||
      !row.name?.trim() ||
      !row.bank?.trim() ||
      !(+row.emi > 0) ||
      !Number.isInteger(+row.day) ||
      +row.day < 1 ||
      +row.day > 31
    )
      return;
    const today = new Date(+now + 19800000).toISOString().slice(0, 10);
    const base = new Date(today + "T00:00:00Z");
    const offset = (d, n) =>
      new Date(+d + n * 86400000).toISOString().slice(0, 10);
    for (const delta of [-1, 0, 1]) {
      const anchor = new Date(
        Date.UTC(base.getUTCFullYear(), base.getUTCMonth() + delta, 1),
      );
      const y = anchor.getUTCFullYear(),
        m = anchor.getUTCMonth() + 1,
        month = anchor.toISOString().slice(0, 7);
      const [a, b] = row.first.split("-").map(Number),
        age = (y - a) * 12 + m - b;
      if (age < 0 || age >= +row.term) continue;
      const day = Math.min(+row.day, new Date(Date.UTC(y, m, 0)).getUTCDate());
      const due = new Date(Date.UTC(y, m - 1, day)),
        log = row.log[month] || {};
      if (/^paid|^verified|^settled/i.test(log.status||"") || log.paid || row.optedOut || row.stopped || /\bstop\b/i.test(log.reason||"")) continue;
      const second = +row.day === 2;
      for (const [stage, shift, kind] of offsets(row.day)) {
        const recovery = recoverFinal && today==="2027-01-01" && second && stage==="final" &&
          month==="2027-01" && offset(due,-1)===today;
        if (!recovery && offset(due, shift) !== today) continue;
        if (recovery && (log.sent==="2026-12-31" || log.lastReply || log.reason ||
          (log.status && !["Awaiting reply","Pending"].includes(log.status)) ||
          Object.keys(row.jobs||{}).some(k=>k.endsWith(":2027-01:due")||k.endsWith(":2027-01:check")))) continue;
        const language = row.lang === "বাংলা" ? "bn" : "en_US",
          name = "mobile_ghar_emi_" + kind;
        const allowed = (n) =>
          approved.some(
            (t) =>
              t.name === n &&
              t.language === language &&
              t.status === "APPROVED" &&
              t.category === "UTILITY",
          );
        const next =
          "mobile_ghar_emi_" +
          (second && !recovery && stage === "final" ? "first" : stage) +
          "_v2";
        // First v2 says two days. Never use it three days out, or final v2 two days out.
        const rich =
          !(second && stage === "first") &&
          language === "en_US" &&
          allowed(next);

        const key = [row.id, month, stage].join(":");
        if (row.jobs?.[key] || log.sent === today) continue;
        if (!rich && !allowed(name)) {
          if (
            second ||
            !allowBackup ||
            stage !== "final" ||
            row.branch !== "Silchar"
          )
            continue;
          const d = due.toLocaleDateString("en-GB", {
            day: "2-digit",
            month: "long",
            year: "numeric",
            timeZone: "UTC",
          });
          const amount = Number(row.emi).toLocaleString("en-IN", {
            maximumFractionDigits: 2,
          });
          const text =
            language === "bn"
              ? `📌 *কাল কিস্তির তারিখ*\nনমস্কার ${row.name.trim()},\n📱 ${row.model} · ${row.bank}\n💰 ₹${amount} · ${d}\nঅটো-ডেবিটের জন্য অ্যাকাউন্টে পর্যাপ্ত টাকা রাখুন। কিস্তি দিয়ে থাকলে এই বার্তাটি উপেক্ষা করুন।\nMobile Ghar · Silchar | বন্ধ করতে STOP লিখুন।`
              : `📌 *EMI due tomorrow*\nDear ${row.name.trim()},\n📱 ${row.model} · ${row.bank}\n💰 *₹${amount}* due on *${d}*\nPlease keep sufficient balance for auto-debit. If already paid, please ignore this reminder.\nMobile Ghar · Silchar | Reply STOP to opt out.`;
          return { key, month, to: "91" + row.phone, windowOnly: true, text };
        }
        if (rich) {
          const date = due.toLocaleDateString("en-GB", {
            day: "2-digit",
            month: "long",
            year: "numeric",
            timeZone: "UTC",
          });
          const model = row.model.trim();
          return {
            key,
            month,
            to: "91" + row.phone,
            name: next,
            language,
            params: [
              row.name.trim(),
              model,
              Number(row.emi).toLocaleString("en-IN", {
                maximumFractionDigits: 2,
              }),
              date,
              row.bank,
            ],
          };
        }
        return {
          key,
          month,
          to: "91" + row.phone,
          name,
          language,
          params: [
            row.name,
            row.bank,
            String(row.emi),
            row.model,
            String(day).padStart(2, "0") + "/" + month.slice(-2) + "/" + y,
          ],
        };
      }
    }
  }
  function reply(body, bengali, awaitingReason = false, contact = "") {
    const t = body
      .trim()
      .toLowerCase()
      .replace(/^[✅❌]\s*/, "");
    if (["stop", "unsubscribe", "বন্ধ", "बंद"].includes(t))
      return { optOut: true };
    if (["yes, emi paid", "yes", "হ্যাঁ", "হ্যা", "हाँ"].includes(t))
      return {
        status: "Paid · self-reported",
        answer: bengali
          ? "ধন্যবাদ। সম্ভব হলে কিস্তির রসিদের ছবি পাঠান। অ্যাকাউন্ট নম্বর, ব্যালেন্স ও ব্যক্তিগত তথ্য ঢেকে দিন। OTP বা PIN পাঠাবেন না।"
          : "Thank you for confirming. If available, please share a cropped EMI receipt here. Hide account numbers, balances and personal details. Never share an OTP or PIN.",
      };
    if (
      [
        "no, not paid yet",
        "no",
        "না",
        "नहीं",
        "need help",
        "সাহায্য চাই",
      ].includes(t)
    )
      return {
        status: ["no, not paid yet", "no", "না", "नहीं"].includes(t)
          ? "Not paid"
          : "Needs help",
        askReason: true,
        answer: bengali
          ? "কী অসুবিধা হচ্ছে জানাতে পারেন? ব্যাংকের তথ্য বা OTP পাঠাবেন না। সাহায্যের জন্য এখানে লিখুন বা ফোন করুন " +
            contact
          : "Please tell us briefly what happened. Reply here or call Mobile Ghar at " +
            contact +
            " for help. Do not share bank details, PINs or OTPs.",
      };
    return awaitingReason
      ? { reason: body.slice(0, 500), review: true }
      : { review: true };
  }

  const stages = {
    "2026-12-30": "first",
    "2026-12-31": "final",
    "2027-01-01": "due",
    "2027-01-05": "check",
  };
  const ist = (now) => new Date(+now + 19800000).toISOString();
  function identity(from) {
    if (from === branchSenders.Silchar)
      return { profile: "default", sender: from };
    if (from === sender) return { profile: "mobileghar_emi", sender: from };
    throw Error("Sender mismatch");
  }
  // A daily report groups reservations by original branch. Provider receipts are
  // matched separately by actual sender and message ID, never inferred from acceptance.
  function dailyReport(rows, day) {
    if (!/^\d{4}-\d{2}-\d{2}$/.test(day) || day < "2026-12-30")
      throw Error("Invalid report date");
    const now = new Date(day + "T05:00Z");
    if (!Number.isFinite(+now) || ist(now).slice(0, 10) !== day)
      throw Error("Invalid report date");
    const totals = Object.fromEntries(
      Object.keys(branchSenders).map((b) => [
        b,
        { accepted: 0, failed: 0, held: 0 },
      ]),
    );
    const unreserved = Object.fromEntries(
      Object.keys(totals).map((b) => [b, 0]),
    );
    const receipts = [];
    for (const x of rows) {
      for (const [key, j] of Object.entries(x.jobs || {})) {
        if (!j.at || ist(new Date(j.at)).slice(0, 10) !== day) continue;
        const branch = j.branch || x.branch,
          t = totals[branch];
        if (!t) continue;
        if (j.result === "accepted") {
          t.accepted++;
          const [month, stage] = key.split(":").slice(-2);
          receipts.push({
            month,
            stage,
            branch,
            from: j.from || branchSenders[branch],
            phone: j.phone,
            reference: j.id,
          });
        } else if (j.result === "failed") t.failed++;
        else t.held++;
      }
      if (
        totals[x.branch] &&
        plan(
          x,
          now,
          branchSenders[x.branch],
          templates.map((t) => ({ ...t, status: "APPROVED" })),
        )
      ) {
        totals[x.branch].held++;
        unreserved[x.branch]++;
      }
    }
    return { day, totals, receipts, unreserved };
  }

  return {
    identity,
    ist,
    stages,
    dailyReport,
    plan,
    reply,
    sender,
    branchSenders,
  };
}
