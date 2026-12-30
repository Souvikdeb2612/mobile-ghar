import { getSessionUser } from "@/server/session";
import { getEnv } from "@/server/env";
import { CareError, transaction } from "@/server/care/core";
import { register } from "@/server/care/register";
const send = (x: unknown, status = 200) =>
  Response.json(x, {
    status,
    headers: { "Cache-Control": "private, no-store" },
  });
async function handler(req: Request, ctx: RouteContext<"/api/care/[action]">) {
  const u = await getSessionUser();
  if (!u) return send({ error: "Sign in" }, 401);
  const { action } = await ctx.params;
  try {
    let input: unknown;
    if (req.method === "POST") {
      if (
        req.headers.get("origin") !== new URL(getEnv().APP_URL).origin ||
        !req.headers.get("content-type")?.startsWith("application/json")
      )
        return send({ error: "Forbidden" }, 403);
      const data = await req.text();
      if (data.length > 3000000) return send({ error: "File too large" }, 413);
      input = JSON.parse(data);
    }
    const b = new URL(req.url).searchParams.get("branch") || "";
    const result = await transaction((c) => register(c, u, action, b, input));
    return send(result);
  } catch (e) {
    return e instanceof CareError
      ? send({ error: e.message }, e.status)
      : send({ error: "Check the details or refresh the register." }, 400);
  }
}
export { handler as GET, handler as POST };
