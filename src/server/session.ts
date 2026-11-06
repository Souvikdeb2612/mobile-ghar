import "server-only";
import { headers } from "next/headers";
import { forbidden, redirect } from "next/navigation";
import { cache } from "react";
import { can, type Permission, type Role } from "@/lib/permissions";
import type { Actor } from "./actor";
import { getAuth } from "./auth";
import { PermissionError, UserError } from "./errors";

export type SessionUser = { id: string; name: string; username: string; role: Role };

/** The signed-in, active user for this request, or null. Checked against the database each request. */
export const getSessionUser = cache(async (): Promise<SessionUser | null> => {
  // Read the request headers first: this marks the page as dynamic before any
  // configuration is touched, so `next build` never tries to prerender it.
  const requestHeaders = await headers();
  const result = await getAuth().api.getSession({ headers: requestHeaders });
  if (!result) return null;
  const user = result.user;
  if (!user.active) return null;
  return {
    id: user.id,
    name: user.name,
    username: user.username ?? "",
    role: user.role === "admin" ? "admin" : "staff",
  };
});

/** For pages: sends signed-out visitors to the sign-in page. */
export async function requireUser(): Promise<SessionUser> {
  const user = await getSessionUser();
  if (!user) redirect("/sign-in");
  return user;
}

/** For pages: shows the 403 page when the user lacks the permission. */
export async function requirePermission(permission: Permission): Promise<SessionUser> {
  const user = await requireUser();
  if (!can(user.role, permission)) forbidden();
  return user;
}

/** For server actions: throws a UserError the form can show. */
export async function actionUser(permission: Permission): Promise<SessionUser> {
  const user = await getSessionUser();
  if (!user) throw new UserError("Your session has ended. Sign in again.");
  if (!can(user.role, permission)) throw new PermissionError();
  return user;
}

export function toActor(user: SessionUser): Actor {
  return { id: user.id, role: user.role, name: user.name };
}

export function clientIp(h: Headers): string | null {
  const forwarded = h.get("x-forwarded-for");
  if (forwarded) return forwarded.split(",")[0]!.trim() || null;
  return h.get("x-real-ip");
}
