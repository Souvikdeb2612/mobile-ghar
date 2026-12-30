"use client";

import {
  Boxes,
  CalendarClock,
  ChevronRight,
  FlaskConical,
  Gift,
  History,
  LayoutDashboard,
  ChartNoAxesCombined,
  Menu,
  MessageCircle,
  Search,
  Settings,
  Upload,
  Users,
  X,
  type LucideIcon,
} from "lucide-react";
import Link from "next/link";
import { usePathname } from "next/navigation";
import { Dialog } from "radix-ui";
import { useState, type ReactNode } from "react";
import { cn } from "@/lib/utils";
import { NAV_ITEMS, type NavItem } from "./nav-items";
import { SearchBox } from "./search-box";

const ICONS: Record<NavItem["icon"], LucideIcon> = { LayoutDashboard, Users, CalendarClock, Gift, MessageCircle, History, Upload, Settings, ChartNoAxesCombined, Boxes };

function isActive(pathname: string, href: string) {
  if (href === "/customers" && pathname.startsWith("/purchases/")) return true;
  return href === "/" ? pathname === "/" : pathname === href || pathname.startsWith(`${href}/`);
}

export function SidebarNav({ items }: { items: NavItem[] }) {
  const pathname = usePathname();
  return (
    <nav aria-label="Main" className="space-y-7">
      {["Store", "Administration"].map((group) => {
        const links = items.filter((item) => Boolean(item.adminOnly) === (group === "Administration"));
        if (!links.length) return null;
        return (
          <div key={group} className="space-y-1">
            <p className="mb-2 px-3 text-xs font-semibold tracking-[0.07em] text-muted-foreground uppercase">{group}</p>
            {links.map((item) => {
              const Icon = ICONS[item.icon];
              const active = isActive(pathname, item.href);
              return (
                <Link
                  key={item.href}
                  href={item.href}
                  aria-current={active ? "page" : undefined}
                  className={cn(
                    "relative flex min-h-11 items-center gap-3 rounded-lg px-3 text-sm font-medium transition-colors",
                    active
                      ? "bg-accent font-semibold text-accent-foreground before:absolute before:inset-y-3 before:left-0 before:w-[3px] before:rounded-r-full before:bg-primary"
                      : "text-muted-foreground hover:bg-muted hover:text-foreground",
                  )}
                >
                  <Icon className="size-[1.1rem]" aria-hidden />
                  {item.label}
                </Link>
              );
            })}
          </div>
        );
      })}
    </nav>
  );
}

export function WorkspaceHeader({ brand, mode }: { brand: ReactNode; mode: "dry_run" | "allowlist" | "live" }) {
  const pathname = usePathname();
  const localSearch = pathname === "/" || pathname === "/search";
  const section = NAV_ITEMS.find((item) => isActive(pathname, item.href))?.label ?? "Search";
  const modeDescription = mode === "dry_run" ? "WhatsApp messages are not sent." : "Only allow-listed numbers receive WhatsApp messages.";
  return (
    <header className="sticky top-0 z-20 border-b bg-card/95 backdrop-blur">
      <div className="mx-auto flex min-h-16 max-w-[90rem] items-center gap-2 px-4 py-2 sm:gap-4 sm:px-6 lg:px-8">
        <div className="mr-auto lg:hidden">{brand}</div>
        <p className="mr-auto hidden items-center gap-2 text-sm text-muted-foreground lg:flex">
          Workspace <ChevronRight className="size-3.5" aria-hidden /> <span className="font-semibold text-foreground">{section}</span>
        </p>
        {!localSearch && <SearchBox key={pathname} className="hidden max-w-80 sm:flex" />}
        {mode !== "live" && (
          <span title={modeDescription} className="inline-flex min-h-8 shrink-0 items-center gap-1.5 rounded-full bg-warning-soft px-2.5 text-xs font-semibold text-warning">
            <FlaskConical className="size-3.5" aria-hidden />
            <span><span className="sr-only sm:not-sr-only">WhatsApp </span>{mode === "dry_run" ? "Dry run" : "Test mode"}</span>
            <span className="hidden lg:sr-only lg:inline">{modeDescription}</span>
          </span>
        )}
        {!localSearch && (
          <Link href="/search" aria-label="Customer search" className="grid size-11 shrink-0 place-items-center rounded-lg border text-primary transition-colors hover:bg-muted sm:hidden">
            <Search className="size-4.5" aria-hidden />
          </Link>
        )}
      </div>
      {mode !== "live" && (
        <p className="border-t border-warning/10 bg-warning-soft px-4 py-1.5 text-center text-xs text-warning lg:hidden">
          {modeDescription}
        </p>
      )}
    </header>
  );
}

const BOTTOM = ["/", "/customers", "/emis", "/rewards"];

/** Phone navigation: four main tabs plus "More" for the rest. */
export function BottomNav({ items, footer }: { items: NavItem[]; footer: ReactNode }) {
  const pathname = usePathname();
  const [open, setOpen] = useState(false);
  const main = items.filter((i) => BOTTOM.includes(i.href));
  const more = items.filter((i) => !BOTTOM.includes(i.href));
  const moreActive = more.some((i) => isActive(pathname, i.href));
  return (
    <nav
      aria-label="Main"
      className="fixed inset-x-0 bottom-0 z-30 border-t bg-card/95 pb-[env(safe-area-inset-bottom)] shadow-[0_-4px_20px_#153e3210] backdrop-blur lg:hidden"
    >
      <ul className="grid grid-cols-5">
        {main.map((item) => {
          const Icon = ICONS[item.icon];
          const active = isActive(pathname, item.href);
          return (
            <li key={item.href}>
              <Link
                href={item.href}
                aria-current={active ? "page" : undefined}
                className={cn(
                  "flex min-h-15 flex-col items-center justify-center gap-0.5 py-1.5 text-[0.6875rem] font-medium",
                  active ? "font-semibold text-primary" : "text-muted-foreground",
                )}
              >
                <span className={cn("grid h-7 w-11 place-items-center rounded-full transition-colors", active && "bg-accent")}>
                  <Icon className="size-[1.125rem]" aria-hidden />
                </span>
                {item.label}
              </Link>
            </li>
          );
        })}
        <li>
          <Dialog.Root open={open} onOpenChange={setOpen}>
            <Dialog.Trigger
              className={cn(
                "flex min-h-15 w-full cursor-pointer flex-col items-center justify-center gap-0.5 py-1.5 text-[0.6875rem] font-medium",
                moreActive ? "font-semibold text-primary" : "text-muted-foreground",
              )}
            >
              <span className={cn("grid h-7 w-11 place-items-center rounded-full transition-colors", moreActive && "bg-accent")}>
                <Menu className="size-[1.125rem]" aria-hidden />
              </span>
              More
            </Dialog.Trigger>
            <Dialog.Portal>
              <Dialog.Overlay className="fixed inset-0 z-40 bg-foreground/40 motion-safe:data-[state=open]:animate-in motion-safe:data-[state=open]:fade-in" />
              <Dialog.Content className="fixed inset-x-0 bottom-0 z-50 max-h-[85dvh] overflow-y-auto rounded-t-2xl bg-card p-4 pb-[calc(1rem+env(safe-area-inset-bottom))] shadow-lg motion-safe:data-[state=open]:animate-in motion-safe:data-[state=open]:slide-in-from-bottom">
                <div className="mb-3 flex items-center justify-between">
                  <Dialog.Title className="text-base font-semibold">More</Dialog.Title>
                  <Dialog.Close className="rounded-md p-2 hover:bg-muted" aria-label="Close">
                    <X className="size-5" />
                  </Dialog.Close>
                </div>
                <Dialog.Description className="sr-only">Other sections and your account</Dialog.Description>
                <ul className="space-y-1" onClick={() => setOpen(false)}>
                  {more.map((item) => {
                    const Icon = ICONS[item.icon];
                    return (
                      <li key={item.href}>
                        <Link
                          href={item.href}
                          aria-current={isActive(pathname, item.href) ? "page" : undefined}
                          className="flex items-center gap-3 rounded-md px-3 py-3 text-sm font-medium hover:bg-muted aria-[current=page]:bg-accent aria-[current=page]:text-primary"
                        >
                          <Icon className="size-5 text-muted-foreground" aria-hidden />
                          {item.label}
                        </Link>
                      </li>
                    );
                  })}
                </ul>
                <div className="mt-3 border-t pt-3">{footer}</div>
              </Dialog.Content>
            </Dialog.Portal>
          </Dialog.Root>
        </li>
      </ul>
    </nav>
  );
}
