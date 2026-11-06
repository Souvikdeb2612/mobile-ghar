import { Badge } from "@/components/ui/badge";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { formatDateTime } from "@/lib/dates";
import { getDb } from "@/server/db";
import { listUsers } from "@/server/services/users";
import { requirePermission } from "@/server/session";
import { CreateUserForm, UserControls } from "../forms";

export const metadata = { title: "Users" };

export default async function UsersPage() {
  const me = await requirePermission("manageSettings");
  const users = await listUsers(getDb());
  return (
    <div className="space-y-5">
      <Card>
        <CardHeader>
          <div>
            <CardTitle>People who can sign in</CardTitle>
            <CardDescription>Each person has their own login. Deactivating someone signs them out at once.</CardDescription>
          </div>
        </CardHeader>
        <CardContent>
          <ul className="space-y-3">
            {users.map((u) => (
              <li key={u.id} className="space-y-2 rounded-lg border p-3">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div>
                    <p className="font-medium">
                      {u.name} <span className="font-normal text-muted-foreground">@{u.username}</span>
                    </p>
                    <p className="text-xs text-muted-foreground">Last signed in: {u.lastSignInAt ? formatDateTime(u.lastSignInAt) : "never"}</p>
                  </div>
                  <div className="flex gap-2">
                    <Badge tone={u.role === "admin" ? "teal" : "neutral"}>{u.role === "admin" ? "Admin" : "Staff"}</Badge>
                    {!u.active && <Badge tone="danger">Deactivated</Badge>}
                    {u.id === me.id && <Badge>You</Badge>}
                  </div>
                </div>
                <UserControls user={u} isSelf={u.id === me.id} />
              </li>
            ))}
          </ul>
        </CardContent>
      </Card>
      <Card>
        <CardHeader>
          <CardTitle>Add a person</CardTitle>
        </CardHeader>
        <CardContent>
          <CreateUserForm />
        </CardContent>
      </Card>
    </div>
  );
}
