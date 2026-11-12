"use server";

import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { handleAction, type FormState } from "@/server/action";
import { getDb } from "@/server/db";
import { UserError } from "@/server/errors";
import { IMPORT_KINDS, type ImportKind } from "@/server/imports/fields";
import { MAX_IMPORT_BYTES } from "@/server/imports/parse";
import { cancelImport, changeImportSheet, confirmImport, createImportJob, runDryRun } from "@/server/imports/run";
import { enqueue, QUEUES } from "@/server/jobs/boss";
import { actionUser, toActor } from "@/server/session";

const jobId = (formData: FormData) => {
  const id = Number(formData.get("id"));
  if (!Number.isInteger(id) || id <= 0) throw new UserError("Reload the page and try again.");
  return id;
};

export async function uploadImportAction(_prev: FormState, formData: FormData): Promise<FormState> {
  let id = 0;
  const result = await handleAction(async () => {
    const actor = toActor(await actionUser("runImports"));
    const kind = String(formData.get("kind") ?? "");
    if (!(kind in IMPORT_KINDS)) throw new UserError("Choose what the file contains.", "kind");
    const file = formData.get("file");
    if (!(file instanceof File) || file.size === 0) throw new UserError("Choose a file to upload.", "file");
    if (file.size > MAX_IMPORT_BYTES) throw new UserError("The file is larger than 10 MB. Split it into smaller files.", "file");
    id = await createImportJob(getDb(), actor, { kind: kind as ImportKind, fileName: file.name, data: Buffer.from(await file.arrayBuffer()) });
  });
  if (!result?.ok) return result;
  redirect(`/imports/${id}`);
}

export async function chooseSheetAction(_prev: FormState, formData: FormData): Promise<FormState> {
  return handleAction(async () => {
    const actor = toActor(await actionUser("runImports"));
    const id = jobId(formData);
    const sheet = String(formData.get("sheet") ?? "");
    if (!sheet) throw new UserError("Choose a sheet.", "sheet");
    await changeImportSheet(getDb(), actor, id, sheet);
    revalidatePath(`/imports/${id}`);
    return { ok: true, message: `Reading sheet "${sheet}". Match its columns, then run the dry run.` };
  }, formData);
}

export async function dryRunAction(_prev: FormState, formData: FormData): Promise<FormState> {
  return handleAction(async () => {
    const actor = toActor(await actionUser("runImports"));
    const id = jobId(formData);
    const mapping: Record<string, string> = {};
    for (const [k, v] of formData.entries()) {
      if (k.startsWith("map.") && typeof v === "string" && v) mapping[k.slice(4)] = v;
    }
    await runDryRun(getDb(), actor, id, mapping);
    revalidatePath(`/imports/${id}`);
    return { ok: true, message: "Dry run finished. Check the report below, then import." };
  }, formData);
}

export async function confirmImportAction(_prev: FormState, formData: FormData): Promise<FormState> {
  return handleAction(async () => {
    const actor = toActor(await actionUser("runImports"));
    const id = jobId(formData);
    await confirmImport(getDb(), actor, id);
    await enqueue(QUEUES.runImport, { importId: id });
    revalidatePath(`/imports/${id}`);
    return { ok: true, message: "Import started." };
  });
}

export async function cancelImportAction(_prev: FormState, formData: FormData): Promise<FormState> {
  return handleAction(async () => {
    const actor = toActor(await actionUser("runImports"));
    const id = jobId(formData);
    await cancelImport(getDb(), actor, id);
    revalidatePath(`/imports/${id}`);
    revalidatePath("/imports");
    return { ok: true, message: "Import cancelled and the file deleted." };
  });
}
