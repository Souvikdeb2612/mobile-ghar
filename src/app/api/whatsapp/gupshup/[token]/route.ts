/**
 * Gupshup callbacks (docs/whatsapp.md, Setup step 5): delivery reports and
 * replies. Gupshup doesn't sign callbacks, so the URL carries a secret token
 * (GUPSHUP_WEBHOOK_TOKEN); a request with any other token gets 404.
 */
import { getDb } from "@/server/db";
import { errorMessage, log } from "@/server/log";
import { whatsappConfig } from "@/server/whatsapp/config";
import { gupshupEvents, gupshupTokenMatches } from "@/server/whatsapp/gupshup";
import { processEvents } from "@/server/whatsapp/webhook";

export const dynamic = "force-dynamic";

type Context = { params: Promise<{ token: string }> };

async function authorised(context: Context): Promise<Response | null> {
  const expected = whatsappConfig().gupshupWebhookToken;
  if (!expected) {
    log.error("Gupshup callback received but GUPSHUP_WEBHOOK_TOKEN is not set");
    return new Response("Not configured", { status: 503 });
  }
  const { token } = await context.params;
  if (!gupshupTokenMatches(token, expected)) {
    log.warn("Gupshup callback with a wrong token was rejected");
    return new Response("Not found", { status: 404 });
  }
  return null;
}

/** Lets Gupshup's console check that the URL answers. */
export async function GET(_request: Request, context: Context) {
  return (await authorised(context)) ?? new Response("OK", { status: 200 });
}

export async function POST(request: Request, context: Context) {
  const refused = await authorised(context);
  if (refused) return refused;
  let body: unknown;
  try {
    body = await request.json();
  } catch {
    // Not JSON: acknowledge so Gupshup doesn't retry forever.
    log.warn("Gupshup callback wasn't JSON");
    return new Response("OK", { status: 200 });
  }
  const events = gupshupEvents(body);
  if (events.statuses.length === 0 && events.inbound.length === 0) {
    if (events.kind.startsWith("unrecognised")) log.warn("Gupshup callback not recognised", { kind: events.kind });
    else log.debug("Gupshup callback needs no action", { kind: events.kind });
    return new Response("OK", { status: 200 });
  }
  try {
    const counts = await processEvents(getDb(), events.statuses, events.inbound);
    if (counts.statuses || counts.inbound) log.info("Gupshup callback processed", counts);
    return new Response("OK", { status: 200 });
  } catch (err) {
    // A 500 asks Gupshup to try again, which is what we want after a database hiccup.
    log.error("Gupshup callback failed", { error: errorMessage(err) });
    return new Response("Error", { status: 500 });
  }
}
