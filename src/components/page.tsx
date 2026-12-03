import { Check, ChevronDown, ChevronLeft, ChevronRight, Inbox, SlidersHorizontal } from "lucide-react";
import Link from "next/link";
import type { ReactNode } from "react";
import { Badge } from "@/components/ui/badge";
import { buttonVariants } from "@/components/ui/button";
import { cn } from "@/lib/utils";

export function PageHeader({
  title,
  description,
  actions,
  back,
}: {
  title: ReactNode;
  description?: ReactNode;
  actions?: ReactNode;
  back?: { href: string; label: string };
}) {
  return (
    <header className="mb-6 space-y-3">
      {back && (
        <Link href={back.href} className="inline-flex min-h-8 items-center gap-1 rounded-md text-sm font-medium text-muted-foreground transition-colors hover:text-primary">
          <ChevronLeft className="size-4" aria-hidden />
          {back.label}
        </Link>
      )}
      <div className="flex flex-wrap items-start justify-between gap-x-5 gap-y-3">
        <div className="min-w-0 space-y-1.5">
          <h1 className="text-[1.75rem] leading-tight font-semibold tracking-[-0.035em] [overflow-wrap:anywhere] sm:text-[2rem]">{title}</h1>
          {description && <div className="max-w-prose text-sm leading-relaxed text-muted-foreground">{description}</div>}
        </div>
        {actions && <div className="flex max-w-full flex-wrap items-center gap-2 sm:pt-0.5">{actions}</div>}
      </div>
    </header>
  );
}

export function EmptyState({ title, children, action }: { title: string; children?: ReactNode; action?: ReactNode }) {
  return (
    <div className="rounded-xl border border-dashed bg-card px-4 py-9 text-center sm:py-12">
      <span className="mx-auto mb-3 grid size-11 place-items-center rounded-xl bg-accent text-primary">
        <Inbox className="size-5" aria-hidden />
      </span>
      <p className="font-semibold">{title}</p>
      {children && <div className="mx-auto mt-1.5 max-w-md text-sm leading-relaxed text-muted-foreground">{children}</div>}
      {action && <div className="mt-4">{action}</div>}
    </div>
  );
}

export function FilterDisclosure({ count, children }: { count: number; children: ReactNode }) {
  return (
    <details open={count > 0 || undefined} className="group border-t">
      <summary className="flex min-h-11 cursor-pointer list-none items-center gap-2 px-3 text-sm font-semibold text-primary hover:bg-muted/55 focus-visible:outline-offset-[-3px] sm:px-4 [&::-webkit-details-marker]:hidden">
        <SlidersHorizontal className="size-4" aria-hidden />
        More filters
        {count > 0 && <Badge tone="teal">{count} active</Badge>}
        <ChevronDown className="ml-auto size-4 motion-safe:transition-transform group-open:rotate-180" aria-hidden />
      </summary>
      {children}
    </details>
  );
}

export function ProgressSteps({ label, steps, current }: { label: string; steps: string[]; current: number }) {
  return (
    <ol aria-label={label} className="panel flex flex-wrap gap-2 p-2">
      {steps.map((step, index) => (
        <li
          key={step}
          aria-current={index === current ? "step" : undefined}
          className={cn("flex min-h-10 items-center gap-2 rounded-lg px-2.5 text-sm", index === current ? "bg-accent font-semibold text-accent-foreground" : "font-medium text-muted-foreground")}
        >
          <span className={cn("grid size-6 shrink-0 place-items-center rounded-full text-xs", index === current ? "bg-primary text-primary-foreground" : "bg-muted text-primary")} aria-hidden>
            {index < current ? <Check className="size-3.5" /> : index + 1}
          </span>
          {step}
          {index < current && <span className="sr-only">completed</span>}
        </li>
      ))}
    </ol>
  );
}

/** Tabs that are plain links, so each view has its own URL. */
export function LinkTabs({ tabs, current, label = "Views" }: { tabs: Array<{ key: string; label: string; href: string; count?: number }>; current: string; label?: string }) {
  return (
    <nav className="view-tabs" aria-label={label}>
      {tabs.map((t) => (
        <Link key={t.key} href={t.href} aria-current={t.key === current ? "page" : undefined} className="view-tab">
          {t.label}
          {t.count !== undefined && <span className="rounded-full bg-muted px-1.5 text-xs text-muted-foreground">{t.count.toLocaleString("en-IN")}</span>}
        </Link>
      ))}
    </nav>
  );
}

export function Pagination({
  page,
  pageSize,
  total,
  href,
}: {
  page: number;
  pageSize: number;
  total: number;
  href: (page: number) => string;
}) {
  const pages = Math.max(1, Math.ceil(total / pageSize));
  if (pages <= 1) return null;
  const from = (page - 1) * pageSize + 1;
  const to = Math.min(total, page * pageSize);
  return (
    <nav className="mt-4 flex flex-wrap items-center justify-between gap-2 text-sm" aria-label="Pages">
      <span className="text-muted-foreground">
        {from.toLocaleString("en-IN")}–{to.toLocaleString("en-IN")} of {total.toLocaleString("en-IN")}
      </span>
      <div className="flex gap-2">
        {page > 1 ? (
          <Link className={buttonVariants({ variant: "outline", size: "sm" })} href={href(page - 1)}>
            <ChevronLeft aria-hidden /> Previous
          </Link>
        ) : null}
        {page < pages ? (
          <Link className={buttonVariants({ variant: "outline", size: "sm" })} href={href(page + 1)}>
            Next <ChevronRight aria-hidden />
          </Link>
        ) : null}
      </div>
    </nav>
  );
}

/** Builds a URL for the current page with some search params changed. */
export function withParams(path: string, current: Record<string, string | undefined>, changes: Record<string, string | number | undefined>) {
  const params = new URLSearchParams();
  for (const [k, v] of Object.entries({ ...current, ...changes })) {
    if (v !== undefined && v !== "" && v !== null) params.set(k, String(v));
  }
  const qs = params.toString();
  return qs ? `${path}?${qs}` : path;
}

/** A list that reads as a table on laptops and as stacked cards on phones. */
export function ListTable({ head, children, columns }: { head: string[]; children: ReactNode; columns: string }) {
  return (
    <div className="panel overflow-hidden">
      <div className={cn("hidden gap-4 border-b bg-muted/55 px-4 py-3 text-xs font-semibold tracking-[0.07em] text-muted-foreground uppercase md:grid md:px-5", columns)}>
        {head.map((h) => (
          <span key={h}>{h}</span>
        ))}
      </div>
      <ul className="divide-y">{children}</ul>
    </div>
  );
}

export function ListRow({ href, columns, children }: { href?: string; columns: string; children: ReactNode }) {
  const body = <div className={cn("grid grid-cols-1 gap-1.5 px-4 py-3.5 [overflow-wrap:anywhere] md:items-center md:gap-4 md:px-5 [&>*]:min-w-0", columns)}>{children}</div>;
  return (
    <li>
      {href ? (
        <Link href={href} className="relative block pr-7 transition-colors hover:bg-muted/65 focus-visible:outline-offset-[-3px] md:pr-0">
          {body}
          <ChevronRight className="absolute top-4 right-3 size-4 text-muted-foreground md:hidden" aria-hidden />
        </Link>
      ) : body}
    </li>
  );
}

export function DefinitionList({ items }: { items: Array<[ReactNode, ReactNode]> }) {
  return (
    <dl className="grid grid-cols-1 gap-x-6 gap-y-4 sm:grid-cols-2">
      {items.map(([k, v], i) => (
        <div key={i} className="min-w-0">
          <dt className="mb-1 text-xs font-medium text-muted-foreground">{k}</dt>
          <dd className="text-sm font-medium [overflow-wrap:anywhere]">{v ?? "—"}</dd>
        </div>
      ))}
    </dl>
  );
}
