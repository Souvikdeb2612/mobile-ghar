import { requirePermission } from "@/server/session";
import { SettingsTabs } from "./forms";

export default async function SettingsLayout({ children }: LayoutProps<"/settings">) {
  await requirePermission("manageSettings");
  return (
    <div>
      <h1 className="mb-3 text-2xl font-semibold tracking-tight">Settings</h1>
      <SettingsTabs />
      {children}
    </div>
  );
}
