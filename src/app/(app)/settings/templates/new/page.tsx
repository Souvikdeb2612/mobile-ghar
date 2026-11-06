import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { requirePermission } from "@/server/session";
import { TemplateForm } from "../../forms";

export const metadata = { title: "Register template" };

export default async function NewTemplatePage() {
  await requirePermission("manageSettings");
  return (
    <Card>
      <CardHeader>
        <CardTitle>Register a template</CardTitle>
      </CardHeader>
      <CardContent>
        <TemplateForm />
      </CardContent>
    </Card>
  );
}
