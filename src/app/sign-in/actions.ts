"use server";

import { headers } from "next/headers";
import { redirect } from "next/navigation";
import { getAuth } from "@/server/auth";
import type { FormState } from "@/server/action";
import { getDb } from "@/server/db";
import { errorMessage, log } from "@/server/log";
import { loginBlockedReason, recordLoginAttempt } from "@/server/login-limit";
import { clientIp } from "@/server/session";

function safeNext(raw: FormDataEntryValue | null): string {
  const next = typeof raw === "string" ? raw : "";
  return next.startsWith("/") && !next.startsWith("//") ? next : "/";
}

export async function signIn(_prev: FormState, formData: FormData): Promise<FormState> {
  const username = String(formData.get("username") ?? "").trim().toLowerCase();
  const password = String(formData.get("password") ?? "");
  const values = { username };
  if (!username || !password) return { ok: false, message: "Enter your username and password.", values };

  const h = await headers();
  const ip = clientIp(h);
  const db = getDb();
  const blocked = await loginBlockedReason(db, username, ip);
  if (blocked) return { ok: false, message: blocked, values };

  try {
    await getAuth().api.signInUsername({ body: { username, password, rememberMe: true }, headers: h });
  } catch (err) {
    await recordLoginAttempt(db, username, ip, false);
    const code = (err as { body?: { code?: string } })?.body?.code;
    if (code === "FAILED_TO_CREATE_SESSION") {
      // Only reached after a correct password: the account is deactivated.
      return { ok: false, message: "This account has been deactivated. Ask the admin.", values };
    }
    if (code && code !== "INVALID_USERNAME_OR_PASSWORD" && !/INVALID|USERNAME/.test(code)) {
      log.error("Sign-in failed", { error: errorMessage(err), code });
    }
    return { ok: false, message: "Username or password is incorrect.", values };
  }
  await recordLoginAttempt(db, username, ip, true);
  redirect(safeNext(formData.get("next")));
}
