import {canRetry,retryTime} from "./retry.mjs";
export async function execute(db, a, now, rules, directMode = false) {
  const {
    identity,
    ist,
    stages,
    dailyReport,
    plan,
    reply,
    sender,
    branchSenders,
  } = rules;
  const iso = now.toISOString();
  const pair = identity(a.from);
  if (a.action === "probe") {
    const test = await db.batch([
      db.prepare("UPDATE cases SET version=version WHERE 0"),
      db.prepare("SELECT count(*) AS n FROM cases"),
    ]);
    return {
      ready: test.every((r) => r.success),
      records: test[1].results[0].n,
      ...pair,
    };
  }
  if (a.action === "trial" || String(a.key).startsWith("trial-")) {
    if (a.from !== sender) throw Error("Trial sender mismatch");
    throw Error("Trial disabled");
  }
  const { results } = await db
    .prepare("SELECT id,record,version FROM cases")
    .all();
  const rows = results.map((v) => ({ ...v, x: JSON.parse(v.record) }));
  if (a.action === "queue" && a.body?.startsWith("report:")) {
    const day = a.body.slice(7);
    if (
      a.from !== sender ||
      ist(now) < day + "T18:00"
    )
      throw Error("Report unavailable");
    return dailyReport(
      rows.map((r) => r.x),
      day,
    );
  }
  const approved = (a.approved || []).map((s) => {
    const [name, language] = s.split(":");
    return { name, language, category: "UTILITY", status: "APPROVED" };
  });
  const due = [],
    open = [];
  // A backup requires both freshly verified template inventories, never an absent list.
  const routing =
    a.body != null && (a.action === "queue" || a.action === "claim");
  let native = [],
    pending = [];
  if (routing) {
    const blocked =
      a.action === "claim"
        ? { skip: true }
        : { checks: [], windowChecks: [], due: [], ambiguous: 0, contacts: [] };
    if (a.from !== sender || !Array.isArray(a.approved)) return blocked;
    let route;
    try {
      route = JSON.parse(a.body);
    } catch {
      return blocked;
    }
    const valid = (v) =>
      Array.isArray(v) &&
      v.every(
        (t) =>
          typeof t === "string" &&
          /^mobile_ghar_emi_(reminder|check|(first|final|due|check)_v2):(bn|en_US)$/.test(
            t,
          ),
      );
    if (
      route?.mode !== "pending-silchar-v1" ||
      route.from !== branchSenders.Silchar ||
      !valid(route.approved) ||
      !valid(route.pending) ||
      !valid(a.approved) ||
      !route.pending.length ||
      !Number.isSafeInteger(route.at) ||
      route.at > +now ||
      +now - route.at > 300000
    )
      return blocked;
    if (
      a.action === "claim" &&
      (route.checkedPhone !== a.phone || route.bothChatsClear !== true)
    )
      return blocked;
    const inventory = (items) =>
      items.map((s) => {
        const [name, language] = s.split(":");
        return { name, language, category: "UTILITY", status: "APPROVED" };
      });
    native = inventory(route.approved);
    pending = inventory(route.pending);
  }
  const active = rows.filter((r) => r.x.consent === true && !r.x.closed);
  const local = ist(now),
    localDay = local.slice(0, 10),
    hour = Number(local.slice(11, 13));
  for (const r of active) {
    const x = r.x;
    let p;
    if(directMode && ["claim","queue"].includes(a.action)){
      for(const [key,job] of Object.entries(x.jobs||{})){
        if(canRetry(job,now,"91"+x.phone)){
          r.retry??={};r.retry[key]=job;delete x.jobs[key];
        }
      }
    }
    if (directMode) {
      if (a.from !== sender || !["Silchar", "Irongmara"].includes(x.branch))
        continue;
      p = plan({ ...x, branch: "Irongmara" }, now, sender, approved, false,
        x.branch==="Silchar" && localDay==="2027-01-01" && +x.day===2);
    } else if (routing) {
      if (
        x.branch !== "Silchar" ||
        plan(x, now, branchSenders.Silchar, native, false) ||
        !plan(x, now, branchSenders.Silchar, pending, false)
      )
        continue;
      // Plan with the backup sender's templates without changing the stored branch or job key.
      p = plan({ ...x, branch: "Irongmara" }, now, sender, approved, false);
    } else
      p = plan(
        x,
        now,
        a.from,
        approved,
        !(Object.hasOwn(stages, localDay) && +x.day === 1),
      );
    if (
      directMode &&
      localDay === "2026-12-30" &&
      (+x.day !== 2 || p?.month !== "2027-01")
    )
      p = undefined;
    if (p && !x.jobs?.[p.key] && hour >= 10 && hour < 18)
      due.push({ ...p, row: r });
    for (const [key, j] of Object.entries(x.jobs || {}))
      if (
        (j.from || branchSenders[x.branch]) === a.from &&
        j.phone === "91" + x.phone &&
        j.result === "accepted" &&
        +now - Date.parse(j.at) < 20 * 86400000
      )
        open.push({
          key,
          phone: "91" + x.phone,
          at: j.at,
          month: j.month,
          row: r,
          job: j,
        });
  }
  const unique = (phone) =>
    active.filter((r) => "91" + r.x.phone === phone).length === 1;
  const used = new Set();
  for (const r of rows)
    for (const [key, j] of Object.entries(r.x.jobs || {})) {
      used.add(j.phone + ":" + key.split(":").slice(-2).join(":"));
    }
  const unused = (d) =>
    !used.has(d.to + ":" + d.key.split(":").slice(-2).join(":"));
  if (a.action === "queue")
    return {
      checks: due
        .filter((d) => unused(d) && !d.windowOnly && unique(d.to))
        .map((d) => ({ key: d.key, phone: d.to })),
      windowChecks: due
        .filter((d) => unused(d) && d.windowOnly && unique(d.to))
        .map((d) => ({ key: d.key, phone: d.to })),
      due: due
        .filter((d) => unused(d) && !d.windowOnly && unique(d.to))
        .map((d) => d.key),
      ambiguous: due.filter((d) => !unique(d.to)).length,
      contacts: routing
        ? []
        : open
            .filter((o) => unique(o.phone))
            .map((o) => ({
              phone: o.phone,
              key: o.key,
              since: o.at,
              reference: o.job.id,
            })),
    };
  async function save(r) {
    r.x.updated = iso;
    r.x.by = "EMI Care · WhatsApp";
    const v = await db
      .prepare(
        "UPDATE cases SET record=?,version=version+1 WHERE id=? AND version=?",
      )
      .bind(JSON.stringify(r.x), r.id, r.version)
      .run();
    if (!v.meta.changes) throw Error("Conflict; reload");
  }
  if (a.action === "claim") {
    const d = due.find((d) => unused(d) && d.key === a.key && unique(d.to));
    if (!d || a.phone !== d.to) return { skip: true };
    if (d.windowOnly) {
      const t = Date.parse(a.timestamp);
      if (
        a.phone !== d.to ||
        !a.messageId ||
        !Number.isFinite(t) ||
        t > +now ||
        +now - t >= 23.9 * 3600000
      )
        return { skip: true };
    } else if (a.timestamp) return { skip: true };
    const { row, ...payload } = d;
    const x = row.x;
    x.jobs ??= {};
    const prior=row.retry?.[d.key];
    Object.assign(x.jobs,row.retry||{});
    x.jobs[d.key] = {
      ...(prior?{retries:(prior.retries||0)+1,history:[...(prior.history||[]),{at:prior.at,code:prior.code}]}:{}),
      month: d.month,
      at: iso,
      result: "reserved",
      phone: d.to,
      from: a.from,
      branch: x.branch,
      ...(directMode ? { transport: "direct-meta" } : {}),
    };
    await save(row);
    return payload;
  }
  if (a.action === "finish") {
    const r = rows.find((r) => r.x.jobs?.[a.key]?.result === "reserved");
    if (
      !r ||
      (r.x.jobs[a.key].from || branchSenders[r.x.branch]) !== a.from ||
      !["accepted", "failed", "unknown"].includes(a.result)
    )
      return { skip: true };
    const j = r.x.jobs[a.key];
    j.result = a.result;
    j.id = a.messageId || "";
    if(j.result==="failed"){
      j.code=Number(a.code)||0;
      j.nextTry=retryTime(j,j.code,now);
    }
    const l = (r.x.log[j.month] ??= {});
    l.delivery = a.result;
    if (a.result === "accepted")
      l.sent = new Date(+now + 19800000).toISOString().slice(0, 10);
    await save(r);
    return { saved: true };
  }
  if (a.action === "inbound") {
    const t = Date.parse(a.timestamp);
    if (
      !a.messageId ||
      !a.body ||
      !Number.isFinite(t) ||
      t > +now + 60000 ||
      +now - t >= 86400000
    )
      return { skip: true };
    const o = open.find(
      (o) =>
        o.key === a.key &&
        o.phone === a.phone &&
        o.job.phone === a.phone &&
        Date.parse(o.at) <= t,
    );
    if (!o || !unique(o.phone)) return { skip: true };
    const r = o.row,
      x = r.x;
    if (x.seen?.includes(a.messageId)) return { skip: true };
    const l = (x.log[o.month] ??= {}),
      b = reply(a.body, x.lang === "বাংলা", l.waiting, "+" + a.from);
    if (
      !b.optOut &&
      (t <= Date.parse(l.lastReply || "1970-01-01") ||
        open.some(
          (v) =>
            v.phone === o.phone && v.month !== o.month && Date.parse(v.at) <= t,
        ))
    )
      return { manualReview: true };
    x.seen = [...(x.seen || []).slice(-99), a.messageId];
    l.lastReply = a.timestamp;
    if (b.optOut) {
      x.consent = false;
      l.reason = "STOP · WhatsApp opt-out";
    } else if (b.status) {
      l.status = b.status;
      l.waiting = !!b.askReason;
    } else if (b.reason) {
      l.reason = b.reason;
      l.waiting = false;
    } else return { manualReview: true };
    await save(r);
    return { saved: true, answer: b.answer || null };
  }
  throw Error("Unknown action");
}
