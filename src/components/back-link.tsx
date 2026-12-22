"use client";

import { ChevronLeft } from "lucide-react";
import Link from "next/link";
import { useEffect, useState, type MouseEvent, type ReactNode } from "react";
import { backLabel, findBackEntry, type HistoryEntry } from "@/lib/back-target";

/** The bits of the browser's Navigation API this uses (not in every browser yet). */
type NavigationLike = {
  currentEntry: { index: number } | null;
  entries(): Array<{ url: string | null; index: number }>;
};

type Target = { href: string; label: string; delta: number };

function historyTarget(fallback: { href: string; label: string }): Target | null {
  const nav = (window as unknown as { navigation?: NavigationLike }).navigation;
  const current = nav?.currentEntry;
  if (!nav || !current) return null;
  const entries: HistoryEntry[] = nav.entries().flatMap((e) => (e.url ? [{ url: e.url, index: e.index }] : []));
  const entry = findBackEntry(entries, current.index, window.location.href);
  if (!entry) return null;
  const url = new URL(entry.url);
  return { href: url.pathname + url.search + url.hash, label: backLabel(entry.url, fallback), delta: entry.index - current.index };
}

/**
 * Goes back to the page the user came from, with its filters, tab and scroll
 * position, stepping over forms they've just saved. When the tab has no such
 * page (a new tab, a shared link, or a browser without the Navigation API),
 * it's a plain link to `href`.
 */
export function BackLink({ href, label, className, children }: { href: string; label: string; className?: string; children?: ReactNode }) {
  const [target, setTarget] = useState<Target | null>(null);

  useEffect(() => {
    // Read after hydration, since the server can't see the tab's history, and
    // again whenever this page's own URL changes (a tab, a filter, ?saved=1).
    const update = () => setTarget(historyTarget({ href, label }));
    update();
    const nav = (window as unknown as { navigation?: EventTarget }).navigation;
    nav?.addEventListener("currententrychange", update);
    return () => nav?.removeEventListener("currententrychange", update);
  }, [href, label]);

  function onClick(event: MouseEvent<HTMLAnchorElement>) {
    if (event.metaKey || event.ctrlKey || event.shiftKey || event.altKey || event.button !== 0) return;
    const now = historyTarget({ href, label });
    if (!now) return;
    event.preventDefault();
    window.history.go(now.delta);
  }

  const shown = target?.label ?? label;
  return (
    <Link href={target?.href ?? href} onClick={onClick} className={className}>
      {children ?? (
        <>
          <ChevronLeft className="size-4" aria-hidden />
          {shown}
        </>
      )}
    </Link>
  );
}
