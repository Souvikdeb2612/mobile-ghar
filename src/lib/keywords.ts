/**
 * Opt-out and opt-in keywords in inbound WhatsApp messages (SPEC §3.4).
 * A message matches when, ignoring case, surrounding spaces and punctuation,
 * it is exactly one of the keywords: "Stop", "STOP!" and " stop " all match
 * STOP, but "please don't stop" doesn't.
 */

export function normaliseKeywordText(s: string): string {
  return s
    .normalize("NFC")
    .replace(/\s+/g, " ")
    .trim()
    .replace(/^[\p{P}\p{S}\s]+|[\p{P}\p{S}\s]+$/gu, "")
    .toLocaleUpperCase("en-IN");
}

export function matchKeyword(text: string, keywords: readonly string[]): string | null {
  const t = normaliseKeywordText(text);
  if (t === "") return null;
  for (const k of keywords) {
    if (normaliseKeywordText(k) === t) return k;
  }
  return null;
}

export const DEFAULT_OPT_OUT_KEYWORDS = ["STOP", "UNSUBSCRIBE"];
export const DEFAULT_OPT_IN_KEYWORDS = ["YES"];
