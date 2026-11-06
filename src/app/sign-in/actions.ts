"use server";

import { sql } from "drizzle-orm";
import { headers } from "next/headers";
import { redirect } from "next/navigation";
import { safeRedirectPath } from "@/lib/safe-redirect";
import { getAuth } from "@/server/auth";
import type { FormState } from "@/server/action";
import { getDb } from "@/server/db";
import { errorMessage, log } from "@/server/log";
import { loginBlockedReason, recordLoginAttempt } from "@/server/login-limit";
import { clientIp } from "@/server/session";

type Outcome = { ok: true } | { ok: false; message: string };

export async function signIn(_prev: FormState, formData: FormData): Promise<FormState> {
  const username = String(formData.get("username") ?? "").trim().toLowerCase();
  const password = String(formData.get("password") ?? "");
  const values = { username };
  if (!username || !password) return { ok: false, message: "Enter your username and password.", values };

  const h = await headers();
  const ip = clientIp(h);
  // One attempt per username at a time, so parallel requests can't slip past the limit.
  const outcome = await getDb().transaction(async (tx): Promise<Outcome> => {
    await tx.execute(sql`select pg_advisory_xact_lock(hashtext(${`sign-in:${username}`}))`);
    const blocked = await loginBlockedReason(tx, username, ip);
    if (blocked) return { ok: false, message: blocked };
    try {
      await getAuth().api.signInUsername({ body: { username, password, rememberMe: true }, headers: h });
    } catch (err) {
      await recordLoginAttempt(tx, username, ip, false);
      const code = (err as { body?: { code?: string } })?.body?.code;
      if (code === "FAILED_TO_CREATE_SESSION") {
        // Only reached after a correct password: the account is deactivated.
        return { ok: false, message: "This account has been deactivated. Ask the admin." };
      }
      if (code && code !== "INVALID_USERNAME_OR_PASSWORD" && !/INVALID|USERNAME/.test(code)) {
        log.error("Sign-in failed", { error: errorMessage(err), code });
      }
      return { ok: false, message: "Username or password is incorrect." };
    }
    await recordLoginAttempt(tx, username, ip, true);
    return { ok: true };
  });
  if (!outcome.ok) return { ok: false, message: outcome.message, values };
  redirect(safeRedirectPath(formData.get("next")));
}
