import { describe, expect, it } from "vitest";
import {
  GUPSHUP_TEMPLATE_URL,
  buildGupshupTemplateForm,
  gupshupEvents,
  gupshupOptInUrl,
  gupshupSender,
  gupshupTokenMatches,
} from "@/server/whatsapp/gupshup";

const cfg = { apiKey: "test-key", appName: "MobileGhar", source: "+919000011111" };
const message = {
  to: "+919000012345",
  templateName: "emi_reminder",
  languageCode: "en",
  gupshupTemplateId: "6b9c1f0e-1234-4abc-9def-001122334455",
  bodyParams: ["Rahul", "2,499"],
};

type Call = { url: string; init: RequestInit };
function fakeFetch(reply: (call: Call) => Response | Promise<Response>) {
  const calls: Call[] = [];
  const impl = (async (url: string | URL | Request, init?: RequestInit) => {
    const call = { url: String(url), init: init ?? {} };
    calls.push(call);
    return reply(call);
  }) as typeof fetch;
  return { impl, calls };
}
const json = (status: number, body: unknown) => new Response(JSON.stringify(body), { status });
const form = (call: Call) => new URLSearchParams(String(call.init.body));

describe("sending through Gupshup", () => {
  it("builds the template form, with a media header when there is one", () => {
    const f = buildGupshupTemplateForm(cfg, { ...message, header: { type: "image", link: "https://example.com/a.jpg" } });
    expect(Object.fromEntries(f)).toEqual({
      source: "919000011111",
      destination: "919000012345",
      "src.name": "MobileGhar",
      template: JSON.stringify({ id: message.gupshupTemplateId, params: ["Rahul", "2,499"] }),
      message: JSON.stringify({ type: "image", image: { link: "https://example.com/a.jpg" } }),
    });
    expect(buildGupshupTemplateForm(cfg, message).has("message")).toBe(false);
  });

  it("marks the number as opted in, then sends, and returns Gupshup's message id", async () => {
    const { impl, calls } = fakeFetch((call) =>
      call.url === GUPSHUP_TEMPLATE_URL ? json(202, { status: "submitted", messageId: "ee4a68a0-1203-4c85-8dc3-49d0b3226a35" }) : new Response("", { status: 202 }),
    );
    expect(await gupshupSender(cfg, impl)(message)).toEqual({ ok: true, wamid: "ee4a68a0-1203-4c85-8dc3-49d0b3226a35" });
    expect(calls.map((c) => c.url)).toEqual([gupshupOptInUrl("MobileGhar"), GUPSHUP_TEMPLATE_URL]);
    expect(Object.fromEntries(form(calls[0]!))).toEqual({ user: "919000012345" });
    for (const c of calls) expect(c.init.headers).toMatchObject({ apikey: "test-key" });
  });

  it("still sends when the opt-in call fails", async () => {
    const { impl } = fakeFetch((call) => {
      if (call.url !== GUPSHUP_TEMPLATE_URL) throw new TypeError("fetch failed");
      return json(202, { status: "submitted", messageId: "abc-123" });
    });
    expect(await gupshupSender(cfg, impl)(message)).toEqual({ ok: true, wamid: "abc-123" });
  });

  it("waits for the admin when the template has no Gupshup ID, without calling Gupshup", async () => {
    const { impl, calls } = fakeFetch(() => json(202, {}));
    expect(await gupshupSender(cfg, impl)({ ...message, gupshupTemplateId: null })).toMatchObject({
      ok: false,
      retryable: true,
      code: "no_gupshup_template_id",
    });
    expect(calls).toHaveLength(0);
  });

  it("reports Gupshup's error, and retries only what can recover", async () => {
    const reply = (status: number, body: unknown) => fakeFetch((call) => (call.url === GUPSHUP_TEMPLATE_URL ? json(status, body) : new Response("", { status: 202 }))).impl;
    expect(await gupshupSender(cfg, reply(400, { status: "error", message: "Invalid Destination" }))(message)).toEqual({
      ok: false,
      retryable: false,
      code: "http_400",
      title: "Gupshup: Invalid Destination (HTTP 400)",
    });
    expect(await gupshupSender(cfg, reply(401, { status: "error", message: "Authentication Failed" }))(message)).toMatchObject({ retryable: true });
    expect(await gupshupSender(cfg, reply(503, "busy"))(message)).toMatchObject({ retryable: true, code: "http_503" });
    expect(await gupshupSender(cfg, reply(200, { status: "error", message: "odd" }))(message)).toMatchObject({ retryable: false, code: "gupshup_error" });
  });

  it("doesn't retry a send that timed out, in case it went", async () => {
    const { impl } = fakeFetch((call) => {
      if (call.url !== GUPSHUP_TEMPLATE_URL) return new Response("", { status: 202 });
      throw new DOMException("timed out", "TimeoutError");
    });
    expect(await gupshupSender(cfg, impl)(message)).toMatchObject({ ok: false, retryable: false, code: "timeout" });
  });
});

describe("Gupshup callbacks", () => {
  const event = (type: string, extra: Record<string, unknown>) => ({
    app: "MobileGhar",
    timestamp: 1763452800123,
    version: 2,
    type: "message-event",
    payload: { type, destination: "919000012345", ...extra },
  });

  it("matches delivery reports on Gupshup's message id", () => {
    for (const status of ["sent", "delivered", "read"] as const) {
      expect(gupshupEvents(event(status, { id: "gBEGkYiEB1VXAglK1ZE", gsId: "ee4a68a0", payload: { ts: 1763452801 } })).statuses).toEqual([
        { id: "ee4a68a0", status, timestamp: "1763452801" },
      ]);
    }
  });

  it("reads failures with their code and reason", () => {
    const sync = gupshupEvents(event("failed", { id: "ee4a68a0", payload: { code: 1008, reason: "User is not Opted in and Inactive" } }));
    expect(sync.statuses).toEqual([
      { id: "ee4a68a0", status: "failed", timestamp: "1763452800", errors: [{ code: 1008, title: "User is not Opted in and Inactive", message: "User is not Opted in and Inactive" }] },
    ]);
    const async = gupshupEvents(event("failed", { id: "gBEGkY", gsId: "ee4a68a0", payload: { code: "131050", reason: "Stopped marketing" } }));
    expect(async.statuses[0]).toMatchObject({ id: "ee4a68a0", errors: [{ code: 131050 }] });
  });

  it("ignores events that change nothing", () => {
    expect(gupshupEvents(event("enqueued", { id: "ee4a68a0", payload: { whatsappMessageId: "x" } }))).toMatchObject({ statuses: [], inbound: [] });
    expect(gupshupEvents({ app: "MobileGhar", timestamp: 1, version: 2, type: "user-event", payload: { phone: "919000012345", type: "opted-in" } })).toMatchObject({
      statuses: [],
      inbound: [],
      kind: "user-event",
    });
    expect(gupshupEvents("nonsense").kind).toBe("unrecognised");
  });

  const inbound = (payload: Record<string, unknown>) => ({ app: "MobileGhar", timestamp: 1763452800123, version: 2, type: "message", payload });

  it("reads a text reply, and a tap on a quick-reply button, as text", () => {
    const text = gupshupEvents(inbound({ id: "wamid.IN1", source: "919000012345", type: "text", payload: { text: "STOP" }, sender: { phone: "919000012345", name: "R" } }));
    expect(text.inbound).toEqual([{ from: "919000012345", id: "wamid.IN1", timestamp: "1763452800", type: "text", text: { body: "STOP" } }]);
    const button = gupshupEvents(inbound({ id: "wamid.IN2", source: "919000012345", type: "text", payload: { text: "Stop offers", type: "button" } }));
    expect(button.inbound[0]).toMatchObject({ from: "919000012345", text: { body: "Stop offers" } });
  });

  it("records other replies without text", () => {
    const image = gupshupEvents(inbound({ id: "wamid.IN3", type: "image", payload: { url: "https://x" }, sender: { phone: "919000012345" } }));
    expect(image.inbound).toEqual([{ from: "919000012345", id: "wamid.IN3", timestamp: "1763452800", type: "image" }]);
  });
});

describe("callback token", () => {
  it("accepts only the configured token", () => {
    const token = "a".repeat(48);
    expect(gupshupTokenMatches(token, token)).toBe(true);
    expect(gupshupTokenMatches("a".repeat(47), token)).toBe(false);
    expect(gupshupTokenMatches("", token)).toBe(false);
  });
});
