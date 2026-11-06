import "server-only";
import { unstable_rethrow } from "next/navigation";
import { z } from "zod";
import { friendlyDbError, UserError } from "./errors";
import { errorMessage, log } from "./log";

/** What a form's server action returns to the page. */
export type FormState = {
  ok: boolean;
  message?: string;
  fieldErrors?: Record<string, string>;
  /** The submitted values, so a failed form keeps what was typed (passwords excluded). */
  values?: Record<string, string>;
} | null;

export class ValidationError extends UserError {
  constructor(public readonly fieldErrors: Record<string, string>) {
    super(Object.values(fieldErrors)[0] ?? "Check the form and try again.");
    this.name = "ValidationError";
  }
}

/** Validates FormData-derived input; throws ValidationError with one message per field. */
export function parseInput<S extends z.ZodType>(schema: S, input: unknown): z.output<S> {
  const result = schema.safeParse(input);
  if (result.success) return result.data;
  const fieldErrors: Record<string, string> = {};
  for (const issue of result.error.issues) {
    const key = issue.path.join(".") || "form";
    fieldErrors[key] ??= issue.message;
  }
  throw new ValidationError(fieldErrors);
}

/**
 * Runs an action body and turns expected failures into a FormState. Pass the
 * FormData so a failed submission returns what was typed.
 */
export async function handleAction(fn: () => Promise<FormState | void>, formData?: FormData): Promise<FormState> {
  try {
    return (await fn()) ?? { ok: true };
  } catch (err) {
    unstable_rethrow(err); // redirect(), notFound() and forbidden() pass through
    const state = failureState(err);
    return formData ? { ...state!, values: echoValues(formData) } : state;
  }
}

function echoValues(formData: FormData): Record<string, string> {
  const values = formObject(formData);
  for (const key of Object.keys(values)) if (/password/i.test(key)) delete values[key];
  return values;
}

export function failureState(err: unknown): FormState {
  if (err instanceof ValidationError) {
    return { ok: false, message: "Check the highlighted fields.", fieldErrors: err.fieldErrors };
  }
  if (err instanceof UserError) {
    return { ok: false, message: err.message, fieldErrors: err.field ? { [err.field]: err.message } : undefined };
  }
  const friendly = friendlyDbError(err);
  if (friendly) {
    return {
      ok: false,
      message: friendly.message,
      fieldErrors: friendly.field ? { [friendly.field]: friendly.message } : undefined,
    };
  }
  log.error("Action failed", { error: errorMessage(err) });
  return { ok: false, message: "Something went wrong. Try again, and tell the admin if it keeps happening." };
}

/** Reads a FormData into a plain object of strings (checkboxes become "on"). */
export function formObject(formData: FormData): Record<string, string> {
  const out: Record<string, string> = {};
  for (const [key, value] of formData.entries()) {
    if (key.startsWith("$ACTION")) continue;
    if (typeof value === "string") out[key] = value;
  }
  return out;
}
