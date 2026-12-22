import { notFound } from "next/navigation";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { LANGUAGES } from "@/lib/schemas";
import { getDb } from "@/server/db";
import { getTemplate } from "@/server/services/templates";
import { requirePermission } from "@/server/session";
import { TemplateForm } from "../../forms";

export const metadata = { title: "Edit template" };

export default async function EditTemplatePage({ params }: PageProps<"/settings/templates/[id]">) {
  await requirePermission("manageSettings");
  const { id } = await params;
  const t = /^\d+$/.test(id) ? await getTemplate(getDb(), Number(id)) : null;
  if (!t) notFound();
  return (
    <Card>
      <CardHeader>
        <CardTitle>
          {t.name} ({LANGUAGES[t.language as keyof typeof LANGUAGES] ?? t.language})
        </CardTitle>
      </CardHeader>
      <CardContent>
        <TemplateForm template={t} />
      </CardContent>
    </Card>
  );
}
