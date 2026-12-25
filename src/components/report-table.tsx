import type { ReactNode } from "react";
import { formatPaise } from "@/lib/money";
import { cn } from "@/lib/utils";

export function ReportTable({ caption, columns, children }: {
  caption: string;
  columns: Array<string | { label: string; number: true }>;
  children: ReactNode;
}) {
  return (
    // relative keeps the screen-reader text, which is absolutely positioned, inside the scroll area.
    <div className="panel relative overflow-x-auto">
      <table className="w-full min-w-[36rem] text-left text-sm [&_td]:px-4 [&_td]:py-3 [&_td[data-number]]:text-right [&_td[data-number]]:tabular-nums [&_tr+tr]:border-t">
        <caption className="sr-only">{caption}</caption>
        <thead className="border-b bg-muted/60 text-xs font-semibold text-muted-foreground">
          <tr>
            {columns.map((column) => {
              const label = typeof column === "string" ? column : column.label;
              return <th key={label} scope="col" className={cn("px-4 py-3", typeof column !== "string" && "text-right")}>{label}</th>;
            })}
          </tr>
        </thead>
        <tbody>{children}</tbody>
      </table>
    </div>
  );
}

export function Unavailable() {
  return <span className="text-muted-foreground"><span aria-hidden>—</span><span className="sr-only">Unavailable</span></span>;
}

/** A profit, or a loss shown with a minus sign in the destructive colour. */
export function ProfitAmount({ paise }: { paise: number }) {
  if (paise >= 0) return <>{formatPaise(paise)}</>;
  return <span className="whitespace-nowrap text-destructive">−{formatPaise(-paise)}<span className="sr-only"> loss</span></span>;
}
