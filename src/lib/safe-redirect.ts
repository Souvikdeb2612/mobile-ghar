/**
 * The path to go to after signing in, from the `next` parameter. Only paths
 * on this site are allowed: anything with a backslash or control character,
 * or that resolves to another origin (//evil.com, /\\evil.com, /%09/evil.com),
 * falls back to the dashboard.
 */
export function safeRedirectPath(raw: unknown): string {
  if (typeof raw !== "string" || raw === "" || !raw.startsWith("/")) return "/";
  if (/[\u0000-\u001f\u007f\\]/.test(raw)) return "/";
  const base = "http://app.invalid";
  try {
    const url = new URL(raw, base);
    if (url.origin !== base) return "/";
    return `${url.pathname}${url.search}${url.hash}`;
  } catch {
    return "/";
  }
}
