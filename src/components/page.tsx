import { ChevronLeft, ChevronRight } from "lucide-react";
import Link from "next/link";
import type { ReactNode } from "react";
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
    <div className="mb-5 space-y-2">
      {back && (
        <Link href={back.href} className="inline-flex items-center gap-1 text-sm text-muted-foreground hover:text-foreground">
          <ChevronLeft className="size-4" aria-hidden />
          {back.label}
        </Link>
      )}
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div className="min-w-0 space-y-1">
          <h1 className="text-2xl font-semibold tracking-tight">{title}</h1>
          {description && <p className="text-sm text-muted-foreground">{description}</p>}
        </div>
        {actions && <div className="flex flex-wrap gap-2">{actions}</div>}
      </div>
    </div>
  );
}

export function EmptyState({ title, children, action }: { title: string; children?: ReactNode; action?: ReactNode }) {
  return (
    <div className="rounded-xl border border-dashed bg-card px-4 py-10 text-center">
      <p className="font-medium">{title}</p>
      {children && <div className="mx-auto mt-1 max-w-md text-sm text-muted-foreground">{children}</div>}
      {action && <div className="mt-4">{action}</div>}
    </div>
  );
}

/** Tabs that are plain links, so each view has its own URL. */
export function LinkTabs({ tabs, current }: { tabs: Array<{ key: string; label: string; href: string; count?: number }>; current: string }) {
  return (
    <div className="-mx-4 mb-4 overflow-x-auto px-4 md:mx-0 md:px-0">
      <nav className="inline-flex gap-1 rounded-lg bg-muted p-1" aria-label="Views">
        {tabs.map((t) => (
          <Link
            key={t.key}
            href={t.href}
            aria-current={t.key === current ? "page" : undefined}
            className={cn(
              "whitespace-nowrap rounded-md px-3 py-1.5 text-sm font-medium",
              t.key === current ? "bg-card shadow-xs" : "text-muted-foreground hover:text-foreground",
            )}
          >
            {t.label}
            {t.count !== undefined && <span className="ml-1.5 text-xs text-muted-foreground">{t.count.toLocaleString("en-IN")}</span>}
          </Link>
        ))}
      </nav>
    </div>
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
    <nav className="mt-4 flex items-center justify-between gap-2 text-sm" aria-label="Pages">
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
    <div className="overflow-hidden rounded-xl border bg-card">
      <div className={cn("hidden gap-4 border-b bg-muted/60 px-4 py-2 text-xs font-medium uppercase tracking-wide text-muted-foreground md:grid", columns)}>
        {head.map((h) => (
          <span key={h}>{h}</span>
        ))}
      </div>
      <ul className="divide-y">{children}</ul>
    </div>
  );
}

export function ListRow({ href, columns, children }: { href?: string; columns: string; children: ReactNode }) {
  const body = <div className={cn("grid grid-cols-1 gap-1 px-4 py-3 md:items-center md:gap-4", columns)}>{children}</div>;
  return <li>{href ? <Link href={href} className="block hover:bg-muted/50">{body}</Link> : body}</li>;
}

export function DefinitionList({ items }: { items: Array<[ReactNode, ReactNode]> }) {
  return (
    <dl className="grid grid-cols-1 gap-x-6 gap-y-3 sm:grid-cols-2">
      {items.map(([k, v], i) => (
        <div key={i} className="min-w-0">
          <dt className="text-xs text-muted-foreground">{k}</dt>
          <dd className="break-words text-sm font-medium">{v ?? "—"}</dd>
        </div>
      ))}
    </dl>
  );
}
