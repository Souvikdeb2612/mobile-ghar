import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Badge } from "@/components/ui/badge";
import { getDb } from "@/server/db";
import { getEnv } from "@/server/env";
import { listSlabs } from "@/server/services/rewards";
import { getSettings } from "@/server/settings";
import { requirePermission } from "@/server/session";
import { PROVIDER_LABELS, SEND_MODE_LABELS, whatsappConfig } from "@/server/whatsapp/config";
import { KeywordsForm, MessagingSettingsForm, ReminderSettingsForm, RewardSettingsForm, SlabsForm } from "./forms";

export const metadata = { title: "Settings" };

function Yes({ ok }: { ok: boolean }) {
  return <Badge tone={ok ? "success" : "warning"}>{ok ? "Set" : "Missing"}</Badge>;
}

export default async function SettingsPage() {
  await requirePermission("manageSettings");
  const db = getDb();
  const [s, slabs] = await Promise.all([getSettings(db), listSlabs(db)]);
  const wa = whatsappConfig();
  const env = getEnv();
  return (
    <div className="space-y-5">
      <Card>
        <CardHeader>
          <div>
            <CardTitle>WhatsApp connection</CardTitle>
            <CardDescription>Set on the server in the environment file, not here.</CardDescription>
          </div>
        </CardHeader>
        <CardContent className="space-y-2 text-sm">
          <p>
            <span className="font-medium">Sending:</span> {SEND_MODE_LABELS[wa.mode]}
            {wa.mode === "allowlist" && ` (${wa.allowlist.length} number${wa.allowlist.length === 1 ? "" : "s"})`}
          </p>
          <p>
            <span className="font-medium">Sent through:</span> {PROVIDER_LABELS[wa.provider]}
          </p>
          {wa.provider === "gupshup" ? (
            <>
              <p className="flex flex-wrap gap-x-4 gap-y-1">
                <span>API key, app name and number <Yes ok={Boolean(wa.gupshup)} /></span>
                <span>Callback token <Yes ok={Boolean(wa.gupshupWebhookToken)} /></span>
              </p>
              <p>
                <span className="font-medium">Callback URL for Gupshup:</span>{" "}
                <code className="break-all rounded bg-muted px-1">{env.APP_URL}/api/whatsapp/gupshup/&lt;GUPSHUP_WEBHOOK_TOKEN&gt;</code>
              </p>
            </>
          ) : (
            <>
              <p className="flex flex-wrap gap-x-4 gap-y-1">
                <span>Cloud API details <Yes ok={Boolean(wa.api)} /></span>
                <span>App secret <Yes ok={Boolean(wa.appSecret)} /></span>
                <span>Verify token <Yes ok={Boolean(wa.verifyToken)} /></span>
              </p>
              <p>
                <span className="font-medium">Webhook URL for Meta:</span> <code className="break-all rounded bg-muted px-1">{env.APP_URL}/api/whatsapp/webhook</code>
              </p>
            </>
          )}
        </CardContent>
      </Card>

      <Card>
        <CardHeader>
          <div>
            <CardTitle>EMI reminders</CardTitle>
            <CardDescription>Sent automatically before each due date to customers who haven&apos;t opted out.</CardDescription>
          </div>
        </CardHeader>
        <CardContent>
          <ReminderSettingsForm value={s.reminders} />
        </CardContent>
      </Card>

      <Card>
        <CardHeader>
          <div>
            <CardTitle>Messaging limits and prices</CardTitle>
            <CardDescription>Used for pacing, the cost shown before offers, and the dashboard spend.</CardDescription>
          </div>
        </CardHeader>
        <CardContent>
          <MessagingSettingsForm value={s.messaging} />
        </CardContent>
      </Card>

      <Card>
        <CardHeader>
          <div>
            <CardTitle>Opt-out and opt-in keywords</CardTitle>
          </div>
        </CardHeader>
        <CardContent>
          <KeywordsForm value={s.keywords} />
        </CardContent>
      </Card>

      <Card>
        <CardHeader>
          <div>
            <CardTitle>Rewards</CardTitle>
            <CardDescription>
              One VIP card per bill, whatever its amount. Card numbers are pre-printed and typed in by staff.
            </CardDescription>
          </div>
        </CardHeader>
        <CardContent className="space-y-6">
          <RewardSettingsForm value={s.rewards} />
          <div className="space-y-2">
            <h3 className="font-medium">Reward slabs</h3>
            <p className="text-sm text-muted-foreground">The price of the customer&apos;s next phone, before the reward, decides what the card takes off.</p>
            <SlabsForm slabs={slabs.filter((x) => x.active)} />
          </div>
        </CardContent>
      </Card>
    </div>
  );
}
