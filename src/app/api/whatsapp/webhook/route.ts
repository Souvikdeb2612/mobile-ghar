/**
 * WhatsApp Cloud API webhook (docs/whatsapp.md, Setup step 5).
 * GET answers Meta's subscription check; POST receives statuses and inbound
 * messages, verified with the app secret.
 */
import { getDb } from "@/server/db";
import { errorMessage, log } from "@/server/log";
import { whatsappConfig } from "@/server/whatsapp/config";
import { processWebhook, verifyWebhookSignature, webhookPayloadSchema } from "@/server/whatsapp/webhook";

export const dynamic = "force-dynamic";

export async function GET(request: Request) {
  const url = new URL(request.url);
  const { verifyToken } = whatsappConfig();
  if (
    verifyToken &&
    url.searchParams.get("hub.mode") === "subscribe" &&
    url.searchParams.get("hub.verify_token") === verifyToken
  ) {
    return new Response(url.searchParams.get("hub.challenge") ?? "", { status: 200, headers: { "Content-Type": "text/plain" } });
  }
  return new Response("Forbidden", { status: 403 });
}

export async function POST(request: Request) {
  const { appSecret } = whatsappConfig();
  if (!appSecret) {
    log.error("WhatsApp webhook received but WHATSAPP_APP_SECRET is not set");
    return new Response("Not configured", { status: 503 });
  }
  const raw = Buffer.from(await request.arrayBuffer());
  if (!verifyWebhookSignature(raw, request.headers.get("x-hub-signature-256"), appSecret)) {
    log.warn("WhatsApp webhook with a bad signature was rejected");
    return new Response("Invalid signature", { status: 401 });
  }
  let payload;
  try {
    payload = webhookPayloadSchema.parse(JSON.parse(raw.toString("utf8")));
  } catch {
    // Not something we understand; acknowledge so Meta doesn't retry forever.
    log.warn("WhatsApp webhook payload not recognised");
    return new Response("OK", { status: 200 });
  }
  try {
    const counts = await processWebhook(getDb(), payload);
    if (counts.statuses || counts.inbound) log.info("WhatsApp webhook processed", counts);
    return new Response("OK", { status: 200 });
  } catch (err) {
    // A 500 makes Meta retry, which is what we want after a database hiccup.
    log.error("WhatsApp webhook failed", { error: errorMessage(err) });
    return new Response("Error", { status: 500 });
  }
}
