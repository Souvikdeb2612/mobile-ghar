import { lenders } from "./loan-options.mjs";
export function upcomingLoans(rows, month) {
  return rows
    .filter((r) => !r.closed && r.first > month)
    .sort(
      (a, b) => a.first.localeCompare(b.first) || Number(a.day) - Number(b.day),
    );
}
// Remove only obsolete calendar holds, never actual reservations or delivery history.
export function firstMonthGuard(row) {
  const jobs = { ...row.jobs };
  for (const [k, v] of Object.entries(jobs))
    if (v?.result === "before-start") delete jobs[k];
  return jobs;
}

// Pending orders are view-only until the existing consent form completes them.
export function orderList(drafts, cases, branch, bank, search) {
  const ids = new Set(cases.flatMap((r) => [r.id, r.doId].filter(Boolean)));
  const query = search.trim().toLowerCase();
  return drafts
    .filter((r) => {
      if (
        r.branch === "Review" ||
        (!r.doId && !lenders.includes(r.bank)) ||
        ids.has(r.id) ||
        (r.doId && ids.has(r.doId)) ||
        (branch && r.branch !== branch) ||
        (bank && r.bank !== bank)
      )
        return false;
      ids.add(r.id);
      if (r.doId) ids.add(r.doId);
      return [r.name, r.phone, r.model, r.bank, r.bill_no, r.doId]
        .join(" ")
        .toLowerCase()
        .includes(query);
    })
    .sort(
      (a, b) =>
        String(a.first).localeCompare(String(b.first)) ||
        String(a.name).localeCompare(String(b.name)),
    );
}

export function combinedRegister(saved, pending, pinned = "") {
  const ids = new Set(saved.map((r) => r.id));
  return [...saved, ...pending.filter((r) => !ids.has(r.id))].sort(
    (a, b) =>
      Number(b.id === pinned) - Number(a.id === pinned) ||
      String(a.name || "")
        .trim()
        .localeCompare(String(b.name || "").trim(), "en-IN", {
          sensitivity: "base",
          numeric: true,
        }),
  );
}

export function januarySecond(r) {
  const start = /^(\d{4})-(0[1-9]|1[0-2])$/.exec(r.first);
  if (!start || r.closed || Number(r.day) !== 2) return false;
  const age = (2027 - Number(start[1])) * 12 + 1 - Number(start[2]);
  return age >= 0 && age < Number(r.term);
}

// Only a deliberate checkbox click may construct a one-record completion.
export function consentRequest(row, checked) {
  if (
    checked !== true ||
    !row.id ||
    !row.doId ||
    !row.mappingVersion ||
    row.consent ||
    !januarySecond(row)
  )
    throw Error("Refresh this order before recording consent.");
  const { name, phone, model, bank, amount, lang, mappingVersion } = row;
  return {
    action: "complete",
    id: row.id,
    fields: {
      name,
      phone,
      model,
      bank,
      amount,
      lang,
      entryMapping: mappingVersion,
      consent: true,
    },
  };
}

export function registerAudit(rows) {
  const phones = rows
    .map((x) => String(x.phone || "").trim())
    .filter((p) => /^\d{10}$/.test(p));
  const distinct = new Set(phones).size;
  const jan = rows.filter(januarySecond);
  const sent = new Set();
  let held = 0,
    off = 0,
    failed = 0,
    waiting = 0,
    confirmed = 0;
  for (const x of jan) {
    const job = x.jobs?.[x.id + ":2027-01:first"];
    if (job?.result === "accepted" && job.id) {
      sent.add(job.phone || x.phone);
      if (["delivered", "read"].includes(job.status)) confirmed++;
    } else if (job?.result === "failed") failed++;
    else if (job) held++;
    else if (!x.consent) off++;
    else waiting++;
  }
  return {
    distinct,
    missing: rows.length - phones.length,
    repeat: phones.length - distinct,
    orders: rows.filter((x) => x.doId || x.financeRef).length,
    jan: jan.length,
    sent: sent.size,
    held,
    off,
    failed,
    waiting,
    confirmed,
  };
}
