import { LogOut } from "lucide-react";
import Link from "next/link";
import { Brand, PersonAvatar } from "@/components/brand";
import { BottomNav, SidebarNav, WorkspaceHeader } from "@/components/nav";
import { NAV_ITEMS } from "@/components/nav-items";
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
  const account = (
    <div className="flex items-center gap-2.5">
      <PersonAvatar name={user.name} />
      <div className="min-w-0 flex-1">
        <p className="truncate text-sm font-semibold" title={user.name}>{user.name}</p>
        <p className="text-xs text-muted-foreground">{user.role === "admin" ? "Admin" : "Staff"}</p>
      </div>
      <form action={signOut} className="shrink-0">
        <Button variant="ghost" size="icon" type="submit" aria-label="Sign out" title="Sign out" className="text-muted-foreground">
          <LogOut aria-hidden />
        </Button>
      </form>
    </div>
  );
  const brand = <Link href="/" aria-label="Mobile Ghar dashboard" className="inline-flex rounded-lg"><Brand /></Link>;

  return (
    <div className="min-h-dvh lg:grid lg:grid-cols-[14.5rem_minmax(0,1fr)]">
      <a href="#main-content" className="sr-only z-50 rounded-lg bg-card px-4 py-2 font-semibold focus:not-sr-only focus:fixed focus:top-2 focus:left-2">
        Skip to main content
      </a>
      <aside className="sticky top-0 hidden h-dvh flex-col overflow-y-auto border-r bg-card px-3.5 lg:flex">
        <div className="mx-1 mb-6 border-b px-2 py-5">{brand}</div>
        <SidebarNav items={items} />
        <div className="mt-auto pt-6">
          <div className="border-t px-1 py-4">{account}</div>
        </div>
      </aside>
      <div className="min-w-0">
        <WorkspaceHeader brand={brand} mode={whatsappConfig().mode} />
        <main id="main-content" tabIndex={-1} className="mx-auto max-w-[90rem] px-4 pt-6 pb-[calc(5.25rem+env(safe-area-inset-bottom))] outline-none sm:px-6 lg:px-8 lg:pt-8 lg:pb-12">
          {children}
        </main>
      </div>
      <BottomNav items={items} footer={account} />
    </div>
  );
}
