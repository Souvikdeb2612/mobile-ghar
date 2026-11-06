import { createHmac } from "node:crypto";
import { describe, expect, it } from "vitest";
import { buildTemplatePayload, graphSender } from "@/server/whatsapp/client";
import { verifyWebhookSignature, webhookPayloadSchema } from "@/server/whatsapp/webhook";

const api = { version: "v24.0", phoneNumberId: "123", token: "token" };
const message = {
  to: "+919000012345",
  templateName: "emi_reminder",
  languageCode: "en",
  bodyParams: ["Rahul", "2,499"],
  header: { type: "image" as const, link: "https://example.com/a.jpg" },
};

describe("Cloud API payloads", () => {
  it("builds a template message", () => {
    expect(buildTemplatePayload(message)).toEqual({
      messaging_product: "whatsapp",
      recipient_type: "individual",
      to: "919000012345",
      type: "template",
      template: {
        name: "emi_reminder",
        language: { code: "en" },
        components: [
          { type: "header", parameters: [{ type: "image", image: { link: "https://example.com/a.jpg" } }] },
          { type: "body", parameters: [{ type: "text", text: "Rahul" }, { type: "text", text: "2,499" }] },
        ],
      },
    });
  });

  const respond = (status: number, body: unknown) => (async () => new Response(JSON.stringify(body), { status })) as typeof fetch;

  it("returns the message id on success", async () => {
    const send = graphSender(api, respond(200, { messages: [{ id: "wamid.ABC" }] }));
    expect(await send(message)).toEqual({ ok: true, wamid: "wamid.ABC" });
  });

  it("does not retry template errors", async () => {
    const send = graphSender(api, respond(400, { error: { code: 132000, message: "Number of parameters does not match" } }));
    expect(await send(message)).toMatchObject({ ok: false, retryable: false, code: "132000" });
  });

  it("retries throttling and network errors", async () => {
    expect(await graphSender(api, respond(429, { error: { code: 130429, message: "Rate limit" } }))(message)).toMatchObject({ ok: false, retryable: true });
    const broken = (async () => {
      throw new TypeError("fetch failed");
    }) as typeof fetch;
    expect(await graphSender(api, broken)(message)).toMatchObject({ ok: false, retryable: true, code: "network" });
  });
});

describe("webhook", () => {
  const body = Buffer.from(JSON.stringify({ object: "whatsapp_business_account", entry: [] }));
  const sign = (secret: string) => `sha256=${createHmac("sha256", secret).update(body).digest("hex")}`;

  it("accepts Meta's signature and rejects anything else", () => {
    expect(verifyWebhookSignature(body, sign("app-secret"), "app-secret")).toBe(true);
    expect(verifyWebhookSignature(body, sign("other"), "app-secret")).toBe(false);
    expect(verifyWebhookSignature(body, null, "app-secret")).toBe(false);
    expect(verifyWebhookSignature(body, "sha256=xyz", "app-secret")).toBe(false);
  });

  it("parses status and message events", () => {
    const parsed = webhookPayloadSchema.parse({
      object: "whatsapp_business_account",
      entry: [
        {
          id: "1",
          changes: [
            {
              field: "messages",
              value: {
                messaging_product: "whatsapp",
                statuses: [{ id: "wamid.1", status: "delivered", timestamp: "1767000000", recipient_id: "919000012345" }],
                messages: [{ from: "919000012345", id: "wamid.2", timestamp: "1767000001", type: "text", text: { body: "STOP" } }],
              },
            },
          ],
        },
      ],
    });
    expect(parsed.entry[0]!.changes[0]!.value.statuses![0]!.status).toBe("delivered");
    expect(parsed.entry[0]!.changes[0]!.value.messages![0]!.text!.body).toBe("STOP");
  });
});
