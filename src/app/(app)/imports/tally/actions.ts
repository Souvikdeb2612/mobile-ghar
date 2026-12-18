"use server";

import { revalidatePath } from "next/cache";
import { handleAction } from "@/server/action";
import { getDb } from "@/server/db";
import { UserError } from "@/server/errors";
import { actionUser, toActor } from "@/server/session";
import { changeKey, pairCompany } from "@/server/tally/sync";

export async function manageConnection(form: FormData) {
  let token: string | null = null;
  const result = await handleAction(async () => {
    const actor = toActor(await actionUser("runImports"));
    const operation = form.get("operation");
    if (operation === "pair") {
      token = await pairCompany(getDb(), actor, String(form.get("company") ?? ""), String(form.get("start") ?? ""));
    } else {
      const id = Number(form.get("id"));
      if (!Number.isSafeInteger(id) || id <= 0 || !["replace", "revoke"].includes(String(operation))) {
        throw new UserError("Reload the page and try again.");
      }
      token = await changeKey(getDb(), actor, id, operation === "revoke");
    }
    revalidatePath("/imports/tally");
  });
  return { token: token as string | null, error: result?.ok ? null : result?.message };
}
