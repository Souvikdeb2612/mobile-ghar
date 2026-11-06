import { can, type Permission, type Role } from "@/lib/permissions";
import { PermissionError } from "./errors";

/** Who is doing something: a signed-in user, or the system for automatic jobs. */
export type Actor = { id: string | null; role: Role | "system"; name: string };

export const SYSTEM_ACTOR: Actor = { id: null, role: "system", name: "System" };

export function assertCan(actor: Actor, permission: Permission): void {
  if (!can(actor.role, permission)) throw new PermissionError();
}
