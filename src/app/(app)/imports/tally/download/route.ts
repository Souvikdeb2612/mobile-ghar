import { readFile } from "node:fs/promises";
import path from "node:path";
import { requirePermission } from "@/server/session";

export async function GET() {
  await requirePermission("runImports");
  const name = "MobileGharSync.exe";
  const file = await readFile(path.join(process.cwd(), "connector", "download", name)).catch(() => null);
  if (!file) return new Response("Windows connector missing from this build. Use the Windows artifact in GitHub Actions.", { status: 404 });
  return new Response(new Uint8Array(file), { headers: {
    "Content-Type": "application/octet-stream",
    "Content-Disposition": `attachment; filename="${name}"`,
    "Cache-Control": "private, no-store",
  } });
}
