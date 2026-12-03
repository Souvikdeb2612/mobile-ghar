import { PageHeader } from "@/components/page";
import { requirePermission } from "@/server/session";
import { SettingsTabs } from "./forms";

export default async function SettingsLayout({ children }: LayoutProps<"/settings">) {
  await requirePermission("manageSettings");
  return (
    <div>
      <PageHeader title="Settings" />
      <SettingsTabs />
      {children}
    </div>
  );
}
