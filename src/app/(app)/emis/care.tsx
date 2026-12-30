"use client";
import { useEffect, useState, type FormEvent } from "react";
import Link from "next/link";
import {
  CalendarDays,
  Users,
  Clock3,
  Plus,
  Settings2,
  ChevronRight,
} from "lucide-react";
import { PageHeader, ListTable, EmptyState } from "@/components/page";
import { Button, buttonVariants } from "@/components/ui/button";
import { Input, NativeSelect } from "@/components/ui/input";
import { Badge } from "@/components/ui/badge";
import { branches, lenders } from "@/care/loan-options.mjs";
import { orderList } from "@/care/register.mjs";
import { reminderDates } from "@/care/reminder-dates.mjs";

type Follow = { status?: string; reason?: string; sent?: string };
type Job = { result?: string; status?: string; at?: string };
type Loan = {
  id: string;
  branch: string;
  name: string;
  phone: string;
  model: string;
  bank: string;
  amount: string;
  first: string;
  term: string;
  day: string;
  down: string;
  emi: string;
  lang: string;
  consent: boolean;
  closed: boolean;
  received: boolean;
  log?: Record<string, Follow>;
  jobs?: Record<string, Job>;
  version?: number;
  bill_no?: string;
  doId?: string;
  mappingVersion?: string;
  address?: string;
};
type State = {
  owner: boolean;
  branch: string;
  ready: boolean;
  source?: string;
  digest?: string;
};
type Member = {
  id: string;
  username: string;
  name: string;
  branch: string | null;
};
type Data = { uid: string; rows: Loan[] };
const today = () => new Date(Date.now() + 19800000).toISOString().slice(0, 10);
const amount = (v: string) =>
  Number(v) > 0 ? "₹" + Number(v).toLocaleString("en-IN") : "—";
const date = (d?: string) =>
  d
    ? new Date(d).toLocaleDateString("en-IN", {
        timeZone: "Asia/Kolkata",
        day: "numeric",
        month: "short",
        year: "numeric",
      })
    : "—";
const stages: Record<string, string> = {
  first: "First reminder",
  final: "Second reminder",
  due: "Due date",
  check: "Payment check",
};
const columns = "md:grid-cols-[1.6fr_1.35fr_1fr_1.25fr_auto]";
const statuses = [
  "Awaiting reply",
  "Needs help",
  "Not paid",
  "Paid · self-reported",
];
async function api<T>(path: string, body?: unknown): Promise<T> {
  const res = await fetch("/api/care/" + path, {
    cache: "no-store",
    signal: AbortSignal.timeout(30000),
    ...(body
      ? {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify(body),
        }
      : {}),
  });
  if (!res.headers.get("content-type")?.includes("application/json"))
    throw Error("Sign in again.");
  const data = await res.json();
  if (!res.ok) throw Error(data.error || "Refresh and try again.");
  return data;
}
function active(r: Loan, m: string) {
  const start = Date.parse(r.first + "-01T00:00:00Z");
  const end = new Date(start);
  if (!Number.isFinite(start) || !Number(r.term) || r.closed) return false;
  end.setUTCMonth(end.getUTCMonth() + Number(r.term));
  return r.first <= m && m < end.toISOString().slice(0, 7);
}
const tabs = [
  "Customers",
  "Due this month",
  "Follow-up",
  "Disbursements",
  "Pending details",
  "Calendar",
  "History",
];
export default function Care() {
  const [info, setInfo] = useState<State>();
  const [saved, setSaved] = useState<Data>({ uid: "", rows: [] });
  const [pending, setPending] = useState<Loan[]>([]);
  const [members, setMembers] = useState<Member[]>([]);
  const [branch, setBranch] = useState("");
  const [bank, setBank] = useState("");
  const [tab, setTab] = useState(tabs[0]!);
  const [query, setQuery] = useState("");
  const [month, setMonth] = useState(() => today().slice(0, 7));
  const [limit, setLimit] = useState(25);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const [busy, setBusy] = useState(false);
  const [edit, setEdit] = useState<Loan>();
  const [revision, reload] = useState(0);
  useEffect(() => {
    let live = true,
      loading = false;
    async function load() {
      if (loading) return;
      loading = true;
      try {
        const s = await api<State>("status");
        const [a, p, t] = await Promise.all([
          s.ready ? api<Data>("ledger") : { uid: "", rows: [] },
          s.ready ? api<{ rows: Loan[] }>("pending") : { rows: [] },
          s.owner ? api<Member[]>("team") : [],
        ]);
        if (live) {
          setInfo(s);
          setSaved(a);
          setPending(p.rows);
          setMembers(t);
          setError("");
        }
      } catch (e) {
        if (live) {
          setInfo(undefined);
          setSaved({ uid: "", rows: [] });
          setPending([]);
          setMembers([]);
          setEdit(undefined);
          setError(String(e instanceof Error ? e.message : e));
        }
      } finally {
        loading = false;
      }
    }
    void load();
    const timer = setInterval(() => {
      if (!document.hidden) void load();
    }, 20000);
    document.addEventListener("visibilitychange", load);
    return () => {
      live = false;
      clearInterval(timer);
      document.removeEventListener("visibilitychange", load);
    };
  }, [revision]);
  async function run(fn: () => Promise<string>) {
    setBusy(true);
    setNotice("");
    try {
      const msg = await fn();
      setEdit(undefined);
      setNotice(msg);
      reload((v) => v + 1);
    } catch (e) {
      setNotice(e instanceof Error ? e.message : "Refresh and try again.");
    } finally {
      setBusy(false);
    }
  }
  const owner = !!info?.owner;
  const store = owner ? branch : info?.branch || "";
  const filter = (r: Loan) =>
    (!store || r.branch === store) &&
    (!bank || r.bank === bank) &&
    [r.name, r.phone, r.bank, r.model, r.doId, r.bill_no]
      .join(" ")
      .toLowerCase()
      .includes(query.trim().toLowerCase());
  const loans = saved.rows.filter(filter);
  const drafts = orderList(pending, saved.rows, store, bank, query.trim());
  const due = loans.filter((r) => active(r, month));
  const dueDate = (r: Loan) =>
    reminderDates(month, +r.day).find((e) => e.stage === "due")?.date;
  const events = due
    .flatMap((r) =>
      reminderDates(month, +r.day).map((e) => ({
        ...e,
        r,
        job: r.jobs?.[[r.id, month, e.stage].join(":")],
      })),
    )
    .sort((a, b) => a.date.localeCompare(b.date));
  const history = loans
    .flatMap((r) =>
      Object.entries(r.jobs || {}).map(([key, job]) => ({ r, job, key })),
    )
    .sort((a, b) => String(b.job.at).localeCompare(String(a.job.at)));
  const list = (
    tab === "Pending details"
      ? pending.filter(filter)
      : tab === "Due this month"
        ? due
        : tab === "Follow-up"
          ? due.filter((r) =>
              statuses.slice(1, 3).includes(r.log?.[month]?.status || ""),
            )
          : tab === "Disbursements"
            ? loans.filter((r) => !r.received)
            : [...loans, ...drafts]
  ).sort((a, b) => String(a.name).localeCompare(String(b.name)));
  function choose(t: string) {
    setTab(t);
    setLimit(25);
    setEdit(undefined);
    setNotice("");
  }
  async function save(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    if (!edit) return;
    const fd = new FormData(e.currentTarget);
    const values = {
      ...Object.fromEntries(fd),
      consent: fd.has("consent"),
      received: fd.has("received"),
      closed: fd.has("closed"),
    };
    await run(async () => {
      if (edit.id && !edit.version) {
        await api("pending", {
          action: "complete",
          id: edit.id,
          fields: { ...values, entryMapping: edit.mappingVersion || "" },
        });
      } else {
        const log = { ...edit.log };
        if (edit.version)
          log[month] = {
            ...log[month],
            status: String(fd.get("status")),
            reason: String(fd.get("reason") || ""),
          };
        await api("ledger", {
          ...edit,
          ...values,
          log,
          branch: edit.id ? edit.branch : fd.get("branch") || store,
          id: edit.id || crypto.randomUUID(),
          authorId: saved.uid,
          op: crypto.randomUUID(),
        });
      }
      return "Customer saved.";
    });
  }
  if (!info)
    return (
      <EmptyState
        title={error || "Loading EMI Care…"}
        action={
          error ? (
            <Button onClick={() => reload((v) => v + 1)}>Refresh</Button>
          ) : undefined
        }
      />
    );
  const controls = (
    <div className="flex flex-wrap gap-2">
      <Link
        href="/emis?view=week"
        className={buttonVariants({ variant: "outline" })}
      >
        Tally plans
      </Link>
      {owner && (
        <Button variant="outline" onClick={() => choose("Settings")}>
          <Settings2 />
          Settings
        </Button>
      )}
      {info.ready && (
        <Button
          onClick={() => {
            setNotice("");
            setEdit({
              id: "",
              branch: store || branches[0],
              term: "12",
              lang: "English",
              bank: bank || lenders[0],
            } as Loan);
          }}
        >
          <Plus />
          Add customer
        </Button>
      )}
    </div>
  );
  const flash = notice && (
    <p role="status" className="mb-4 rounded-lg bg-muted p-3 text-sm">
      {notice}
    </p>
  );
  if (edit)
    return (
      <div>
        <PageHeader
          title={edit.name || "Add customer"}
          description={[edit.branch, edit.bank, edit.bill_no, edit.doId]
            .filter(Boolean)
            .join(" · ")}
          actions={
            <Button variant="outline" onClick={() => setEdit(undefined)}>
              Back to register
            </Button>
          }
        />
        {flash}
        <form onSubmit={save} className="panel space-y-5 p-4 md:p-6">
          <fieldset
            className="grid gap-4 text-sm sm:grid-cols-2 lg:grid-cols-3"
            disabled={busy || (!owner && !!edit.version)}
          >
            <label>
              Branch
              <NativeSelect
                name="branch"
                disabled={!owner || !!edit.id}
                defaultValue={edit.branch}
              >
                {branches.map((b) => (
                  <option key={b}>{b}</option>
                ))}
              </NativeSelect>
            </label>
            {(
              [
                ["name", "Customer name"],
                ["phone", "WhatsApp number"],
                ["model", "Model"],
                ["amount", "Disbursement (₹)"],
                ["down", "Down payment (₹)"],
                ["emi", "Monthly EMI (₹)"],
                ["term", "Tenure (months)"],
                ["day", "Due day"],
                ["first", "First EMI month"],
                ["address", "Address"],
              ] as const
            ).map(([k, label]) => (
              <label key={k}>
                {label}
                <Input
                  name={k}
                  defaultValue={edit[k] || ""}
                  type={
                    k === "first"
                      ? "month"
                      : k === "phone"
                        ? "tel"
                        : ["name", "model", "address"].includes(k)
                          ? "text"
                          : "number"
                  }
                  required={k !== "address"}
                  min={k === "first" ? "2000-01" : 0}
                  step={
                    ["amount", "emi", "down"].includes(k) ? "0.01" : undefined
                  }
                  readOnly={
                    !!edit.doId &&
                    ["day", "first", "emi", "term", "down", "amount"].includes(
                      k,
                    )
                  }
                />
              </label>
            ))}
            <label>
              Lender
              <NativeSelect name="bank" defaultValue={edit.bank}>
                {[...new Set([edit.bank, ...lenders].filter(Boolean))].map(
                  (v) => (
                    <option key={v}>{v}</option>
                  ),
                )}
              </NativeSelect>
            </label>
            <label>
              Language
              <NativeSelect name="lang" defaultValue={edit.lang}>
                <option>English</option>
                <option>বাংলা</option>
              </NativeSelect>
            </label>
            {(["consent", "received", "closed"] as const).map(
              (k, i) =>
                (i === 0 || (owner && edit.version)) && (
                  <label className="flex items-center gap-2" key={k}>
                    <input type="checkbox" name={k} defaultChecked={edit[k]} />
                    {
                      [
                        "Customer agreed to WhatsApp reminders",
                        "Disbursement received",
                        "Loan closed",
                      ][i]
                    }
                  </label>
                ),
            )}
            {owner && edit.version && (
              <>
                <label>
                  {month} · Payment follow-up
                  <NativeSelect
                    name="status"
                    defaultValue={edit.log?.[month]?.status}
                  >
                    {statuses.map((v) => (
                      <option key={v}>{v}</option>
                    ))}
                  </NativeSelect>
                </label>
                <label>
                  Reason or notes
                  <Input
                    name="reason"
                    defaultValue={edit.log?.[month]?.reason}
                  />
                </label>
              </>
            )}
          </fieldset>
          {edit.version && (
            <p className="text-sm text-muted-foreground">
              {reminderDates(month, +edit.day)
                .map((e) => stages[e.stage] + " · " + date(e.date))
                .join(" | ")}
            </p>
          )}
          {(owner || !edit.version) && (
            <Button disabled={busy}>Save customer</Button>
          )}
          {edit.phone && (
            <a
              className={buttonVariants({ variant: "outline" })}
              href={"tel:+91" + edit.phone}
            >
              Call customer
            </a>
          )}
        </form>
      </div>
    );
  return (
    <div>
      <PageHeader
        title="EMI Care"
        description={store || "All branches"}
        actions={controls}
      />
      {flash}
      {owner && (!info.ready || tab === "Settings") ? (
        <div className="space-y-5">
          <Button variant="outline" onClick={() => choose("Customers")}>
            Customer register
          </Button>
          <section className="panel space-y-3 p-5">
            <h2 className="font-semibold">Register migration</h2>
            {info.ready ? (
              <p>
                Verified · {saved.rows.length} completed · {pending.length}{" "}
                source entries · {date(info.source)}
              </p>
            ) : (
              <form
                className="space-y-3"
                onSubmit={(e) => {
                  e.preventDefault();
                  const file = new FormData(e.currentTarget).get(
                    "snapshot",
                  ) as File;
                  void run(async () => {
                    const result = await api<{ verified: number }>(
                      "restore",
                      JSON.parse(await file.text()),
                    );
                    return result.verified + " records verified.";
                  });
                }}
              >
                <Input type="file" name="snapshot" required accept=".json" />
                <Button disabled={busy}>Import and verify</Button>
              </form>
            )}
            <p className="text-sm text-muted-foreground">
              This server calculates dates. The original service still sends
              reminders. Changes here do not sync back to that service.
            </p>
          </section>
          <section className="panel space-y-3 p-5">
            <h2 className="font-semibold">Staff access</h2>
            {members.map((m) => (
              <form
                key={m.id}
                className="flex flex-wrap items-center gap-3"
                onSubmit={(e) => {
                  e.preventDefault();
                  const dest = new FormData(e.currentTarget).get("branch");
                  void run(async () => {
                    await api("team", { id: m.id, branch: dest });
                    return "Branch saved.";
                  });
                }}
              >
                <span>
                  {m.name} · @{m.username}
                </span>
                <NativeSelect
                  aria-label={"Branch for " + m.name}
                  name="branch"
                  defaultValue={m.branch || ""}
                  className="max-w-52"
                >
                  <option value="">No access</option>
                  {branches.map((b) => (
                    <option key={b}>{b}</option>
                  ))}
                </NativeSelect>
                <Button disabled={busy} variant="outline">
                  Save branch
                </Button>
              </form>
            ))}
          </section>
        </div>
      ) : (
        <>
          <div className="mb-5 grid grid-cols-2 gap-3 lg:grid-cols-4">
            {(
              [
                ["Customers", loans.length + drafts.length, Users],
                ["Due this month", due.length, CalendarDays],
                ["Pending details", drafts.length, Clock3],
                [
                  "Follow-up",
                  due.filter((r) =>
                    statuses.slice(1, 3).includes(r.log?.[month]?.status || ""),
                  ).length,
                  ChevronRight,
                ],
              ] as const
            ).map(([label, n, Icon]) => (
              <button
                key={label}
                className="panel p-4 text-left hover:border-primary"
                onClick={() => choose(label)}
              >
                <Icon className="mb-2 size-5 text-primary" />
                <span className="block text-sm text-muted-foreground">
                  {label}
                </span>
                <strong className="text-2xl tabular-nums">{n}</strong>
              </button>
            ))}
          </div>
          <div className="mb-4 flex flex-wrap gap-2">
            {tabs
              .filter((t) => owner || t !== "History")
              .map((t) => (
                <Button
                  key={t}
                  size="sm"
                  variant={tab === t ? "default" : "outline"}
                  onClick={() => choose(t)}
                >
                  {t}
                </Button>
              ))}
          </div>
          <div className="panel mb-4 grid gap-3 p-3 sm:grid-cols-2 lg:grid-cols-4">
            <Input
              type="search"
              aria-label="Find customer"
              placeholder="Name, phone, model or bill"
              value={query}
              onChange={(e) => setQuery(e.target.value)}
            />
            {owner && (
              <NativeSelect
                aria-label="Branch"
                value={branch}
                onChange={(e) => setBranch(e.target.value)}
              >
                <option value="">All branches</option>
                {branches.map((b) => (
                  <option key={b}>{b}</option>
                ))}
              </NativeSelect>
            )}
            <NativeSelect
              aria-label="Lender"
              value={bank}
              onChange={(e) => setBank(e.target.value)}
            >
              <option value="">All lenders</option>
              {lenders.map((b) => (
                <option key={b}>{b}</option>
              ))}
            </NativeSelect>
            <Input
              aria-label="EMI month"
              type="month"
              value={month}
              onChange={(e) => setMonth(e.target.value || today().slice(0, 7))}
            />
          </div>
          <p className="mb-3 text-sm text-muted-foreground">
            {tab === "History"
              ? history.length + " message records"
              : tab === "Calendar"
                ? events.length + " schedule entries"
                : list.length + " records"}{" "}
            · Snapshot {date(info.source)} · Reminders still run on the original
            service
          </p>
          {tab === "History" || tab === "Calendar" ? (
            <div className="panel divide-y">
              {(tab === "History" ? history : events)
                .slice(0, limit)
                .map((event, i) => (
                  <div
                    key={i}
                    className="grid gap-1 p-4 text-sm md:grid-cols-4"
                  >
                    <strong>{event.r.name}</strong>
                    <span>{event.r.branch}</span>
                    <span>
                      {"key" in event
                        ? date(event.job.at) +
                          " · " +
                          event.key.split(":").pop()
                        : date(event.date) + " · " + stages[event.stage]}
                    </span>
                    <span>
                      {event.job?.status ||
                        event.job?.result ||
                        (!event.r.consent ||
                        event.r.log?.[month]?.status === statuses[3]
                          ? "Suppressed"
                          : "Scheduled date")}
                    </span>
                  </div>
                ))}
            </div>
          ) : list.length ? (
            <ListTable
              head={["Customer", "Finance", "Monthly EMI", "Status", ""]}
              columns={columns}
            >
              {list.slice(0, limit).map((r) => (
                <li key={r.id}>
                  <button
                    className={
                      "grid w-full gap-1 p-4 text-left text-sm hover:bg-muted/65 md:items-center md:gap-4 md:px-5 " +
                      columns
                    }
                    onClick={() => {
                      setNotice("");
                      setEdit(r);
                    }}
                  >
                    <span className="min-w-0 break-words font-semibold">
                      {r.name || "Missing name"}
                      <small className="block font-normal text-muted-foreground">
                        {r.phone} · {r.branch}
                      </small>
                    </span>
                    <span>
                      {r.bank || "Review lender"}
                      <small className="block text-muted-foreground">
                        {r.model}
                      </small>
                    </span>
                    <span className="font-medium">
                      {amount(r.emi)}
                      <small className="block text-muted-foreground">
                        {active(r, month)
                          ? date(dueDate(r))
                          : r.first || "Details needed"}
                      </small>
                    </span>
                    <span>
                      <Badge
                        tone={
                          !r.version || !r.consent
                            ? "warning"
                            : r.closed
                              ? "neutral"
                              : "teal"
                        }
                      >
                        {!r.version
                          ? "Pending details"
                          : r.closed
                            ? "Closed"
                            : !r.consent
                              ? "No consent"
                              : r.log?.[month]?.status || "Active"}
                      </Badge>
                    </span>
                    <ChevronRight className="hidden size-4 md:block" />
                  </button>
                </li>
              ))}
            </ListTable>
          ) : (
            <EmptyState title="No matching customers" />
          )}
          {limit <
            (tab === "History"
              ? history.length
              : tab === "Calendar"
                ? events.length
                : list.length) && (
            <Button
              className="mt-3"
              variant="outline"
              onClick={() => setLimit(limit + 25)}
            >
              Show more
            </Button>
          )}
        </>
      )}
    </div>
  );
}
