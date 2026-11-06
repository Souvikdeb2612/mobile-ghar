"use client";

import { Search } from "lucide-react";
import { useRouter } from "next/navigation";
import { useState } from "react";
import { cn } from "@/lib/utils";

/** The one search box (SPEC §3.2): mobile, IMEI, bill or card number, or name. */
export function SearchBox({
  defaultValue = "",
  autoFocus,
  size = "default",
  className,
}: {
  defaultValue?: string;
  autoFocus?: boolean;
  size?: "default" | "large";
  className?: string;
}) {
  const router = useRouter();
  const [q, setQ] = useState(defaultValue);
  return (
    <form
      role="search"
      className={cn("relative w-full", className)}
      onSubmit={(e) => {
        e.preventDefault();
        if (q.trim()) router.push(`/search?q=${encodeURIComponent(q.trim())}`);
      }}
    >
      <label htmlFor={`search-${size}`} className="sr-only">
        Search by mobile, IMEI, bill number, card number or name
      </label>
      <Search
        className={cn("pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 text-muted-foreground", size === "large" ? "size-5" : "size-4")}
        aria-hidden
      />
      <input
        id={`search-${size}`}
        type="search"
        name="q"
        value={q}
        onChange={(e) => setQ(e.target.value)}
        autoFocus={autoFocus}
        autoComplete="off"
        enterKeyHint="search"
        placeholder="Mobile, IMEI, bill, card or name"
        className={cn(
          "w-full rounded-lg border border-input bg-card shadow-xs placeholder:text-muted-foreground/70 focus-visible:outline-2 focus-visible:outline-ring",
          size === "large" ? "h-14 pl-11 pr-4 text-lg" : "h-10 pl-9 pr-3 text-base md:text-sm",
        )}
      />
    </form>
  );
}
