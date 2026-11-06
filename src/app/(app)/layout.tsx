import { LogOut } from "lucide-react";
import Link from "next/link";
import { BottomNav, SidebarNav } from "@/components/nav";
import { NAV_ITEMS } from "@/components/nav-items";
import { SearchBox } from "@/components/search-box";
import { Button } from "@/components/ui/button";
import { can } from "@/lib/permissions";
import { requireUser } from "@/server/session";
import { whatsappConfig } from "@/server/whatsapp/config";
import { signOut } from "./actions";

// Every page behind sign-in depends on the session; nothing here is prerendered.
export const dynamic = "force-dynamic";

export default async function AppLayout({ children }: LayoutProps<"/">) {
  const user = await requireUser();
  const items = NAV_ITEMS.filter((i) => !i.adminOnly || can(user.role, "manageSettings"));
  const mode = whatsappConfig().mode;
  const account = (
    <div className="flex items-center justify-between gap-2">
      <div className="min-w-0">
        <p className="truncate text-sm font-medium">{user.name}</p>
        <p className="text-xs text-muted-foreground">{user.role === "admin" ? "Admin" : "Staff"}</p>
      </div>
      <form action={signOut}>
        <Button variant="ghost" size="sm" type="submit">
          <LogOut aria-hidden /> Sign out
        </Button>
      </form>
    </div>
  );
  return (
    <div className="min-h-dvh md:grid md:grid-cols-[15rem_1fr]">
      <aside className="sticky top-0 hidden h-dvh flex-col border-r bg-card px-3 py-4 md:flex">
        <Link href="/" className="mb-6 px-3">
          <span className="block text-xs font-semibold uppercase tracking-[0.2em] text-primary">Mobile Ghar</span>
          <span className="text-sm text-muted-foreground">Ambikapatty, Silchar</span>
        </Link>
        <SidebarNav items={items} />
        <div className="mt-auto border-t px-1 pt-3">{account}</div>
      </aside>
      <div className="min-w-0">
        <header className="sticky top-0 z-20 border-b bg-background/90 backdrop-blur">
          <div className="mx-auto flex max-w-6xl items-center gap-3 px-4 py-2.5">
            <Link href="/" className="shrink-0 text-xs font-semibold uppercase tracking-[0.2em] text-primary md:hidden">
              Mobile Ghar
            </Link>
            <SearchBox className="ml-auto max-w-md" />
          </div>
          {mode !== "live" && (
            <p className="bg-warning-soft px-4 py-1 text-center text-xs text-warning">
              {mode === "dry_run" ? "WhatsApp dry run: no messages are sent." : "WhatsApp test mode: only allow-listed numbers receive messages."}
            </p>
          )}
        </header>
        <main className="mx-auto max-w-6xl px-4 pb-28 pt-5 md:pb-12">{children}</main>
      </div>
      <BottomNav items={items} footer={account} />
    </div>
  );
}
