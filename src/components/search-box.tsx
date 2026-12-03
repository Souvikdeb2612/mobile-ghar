"use client";

import { Search } from "lucide-react";
import Form from "next/form";
import { useEffect, useId, useRef } from "react";
import { cn } from "@/lib/utils";

/** Search by mobile, IMEI, bill number, card number or customer name. */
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
  const id = useId();
  const input = useRef<HTMLInputElement>(null);

  useEffect(() => {
    function focusSearch(e: KeyboardEvent) {
      if (e.key.toLowerCase() !== "k" || !(e.ctrlKey || e.metaKey) || e.altKey || e.shiftKey || e.defaultPrevented || e.isComposing) return;
      const target = e.target;
      if (target instanceof HTMLElement && target.closest("input, textarea, select, [contenteditable], [role='dialog']")) return;
      const field = input.current;
      if (!field?.getClientRects().length) return;
      field.focus();
      if (document.activeElement !== field) return;
      e.preventDefault();
      field.select();
    }
    document.addEventListener("keydown", focusSearch);
    return () => document.removeEventListener("keydown", focusSearch);
  }, []);

  return (
    <Form
      action="/search"
      role="search"
      aria-label="Customer lookup"
      className={cn(
        "flex w-full min-w-0 items-center rounded-lg border border-input bg-card text-foreground focus-within:border-ring focus-within:ring-2 focus-within:ring-ring/35",
        size === "large" ? "min-h-13 gap-2 p-1.5 pl-3.5" : "min-h-10 gap-2 bg-muted/40 px-3",
        className,
      )}
      onSubmit={(e) => {
        if (input.current && !input.current.value.trim()) e.preventDefault();
      }}
    >
      <label htmlFor={id} className="sr-only">
        Search by mobile, IMEI, bill number, card number or name
      </label>
      <Search className="size-4 shrink-0 text-muted-foreground" aria-hidden />
      <input
        ref={input}
        id={id}
        type="search"
        name="q"
        defaultValue={defaultValue}
        autoFocus={autoFocus}
        autoComplete="off"
        enterKeyHint="search"
        required
        aria-keyshortcuts="Control+K Meta+K"
        placeholder={size === "large" ? "Mobile, IMEI, name" : "Search customers"}
        className={cn(
          "min-w-0 flex-1 self-stretch bg-transparent text-base placeholder:text-muted-foreground focus-visible:outline-none",
          size === "default" && "md:text-sm",
        )}
      />
      {size === "large" ? (
        <button type="submit" className="min-h-10 cursor-pointer rounded-md bg-primary px-3.5 text-sm font-semibold text-primary-foreground transition-colors hover:bg-primary-hover">
          Search
        </button>
      ) : (
        <button type="submit" aria-label="Search" className="flex h-7 shrink-0 cursor-pointer items-center justify-center rounded-md border bg-card px-1.5 text-muted-foreground transition-colors hover:text-primary">
          <Search className="size-3.5 md:hidden" aria-hidden />
          <kbd className="hidden font-sans text-xs md:block" aria-hidden>⌘/Ctrl K</kbd>
        </button>
      )}
    </Form>
  );
}
