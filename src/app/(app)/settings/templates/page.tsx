import Link from "next/link";
import { ClearParam } from "@/components/clear-param";
import { EmptyState } from "@/components/page";
import { Alert } from "@/components/ui/alert";
import { Badge } from "@/components/ui/badge";
import { buttonVariants } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { LANGUAGE_CODES, LANGUAGES } from "@/lib/schemas";
import { getDb } from "@/server/db";
import { listTemplates } from "@/server/services/templates";
import { requirePermission } from "@/server/session";
import { whatsappConfig } from "@/server/whatsapp/config";

export const metadata = { title: "Templates" };

export default async function TemplatesPage({ searchParams }: PageProps<"/settings/templates">) {
  await requirePermission("manageSettings");
  const sp = await searchParams;
  const templates = await listTemplates(getDb());
  const viaGupshup = whatsappConfig().provider === "gupshup";
  const names = [...new Set(templates.map((t) => `${t.category}:${t.name}`))];
  return (
    <div className="space-y-5">
      {sp.saved === "1" && <Alert tone="success">Template saved.<ClearParam name="saved" /></Alert>}
      <Card>
        <CardHeader>
          <div>
            <CardTitle>Template registry</CardTitle>
            <CardDescription>
              Create templates and get them approved first ({viaGupshup ? "in the Gupshup console" : "in Meta's WhatsApp Manager"}), then register each language version here{viaGupshup ? " with its Gupshup template ID" : ""}. Every template is needed in English, Hindi, Bengali and Assamese; customers without one in their language get English.
            </CardDescription>
          </div>
          <Link href="/settings/templates/new" className={buttonVariants()}>
            Register a template
          </Link>
        </CardHeader>
        <CardContent>
          {templates.length === 0 ? (
            <EmptyState title="No templates registered">Reminders and offers can&apos;t be sent until at least the English versions are registered.</EmptyState>
          ) : (
            <ul className="space-y-4">
              {names.map((key) => {
                const [category, name] = key.split(":") as ["utility" | "marketing", string];
                const versions = templates.filter((t) => t.name === name && t.category === category);
                return (
                  <li key={key} className="rounded-lg border p-3">
                    <p className="font-medium">
                      {name} <Badge tone={category === "utility" ? "teal" : "warning"}>{category === "utility" ? "EMI reminder" : "Offer"}</Badge>
                    </p>
                    <ul className="mt-2 flex flex-wrap gap-2">
                      {LANGUAGE_CODES.map((lang) => {
                        const v = versions.find((t) => t.language === lang);
                        return v ? (
                          <li key={lang}>
                            <Link href={`/settings/templates/${v.id}`} className={buttonVariants({ variant: "outline", size: "sm" })}>
                              {LANGUAGES[lang]} {!v.active && "(inactive)"} {viaGupshup && !v.gupshupTemplateId && "(no Gupshup ID)"}
                            </Link>
                          </li>
                        ) : (
                          <li key={lang}>
                            <Badge tone="warning">{LANGUAGES[lang]} missing</Badge>
                          </li>
                        );
                      })}
                    </ul>
                  </li>
                );
              })}
            </ul>
          )}
        </CardContent>
      </Card>
    </div>
  );
}
