import { describe, expect, it } from "vitest";
import { matchKeyword, normaliseKeywordText } from "@/lib/keywords";
import { classifySearch } from "@/lib/search-query";

describe("search box (SPEC §3.2)", () => {
  it.each([
    ["9000012345", { kind: "mobile", mobile: "+919000012345" }],
    ["+91 90000 12345", { kind: "mobile", mobile: "+919000012345" }],
    ["09000012345", { kind: "mobile", mobile: "+919000012345" }],
    ["352099001761481", { kind: "imei", imei: "352099001761481" }],
    ["35 209900 176148 1", { kind: "imei", imei: "352099001761481" }],
    ["MG/25-26/00042", { kind: "code", code: "MG/25-26/00042" }],
    ["vc000123", { kind: "code", code: "VC000123" }],
    ["1234", { kind: "code", code: "1234" }],
    ["rahul", { kind: "name", name: "rahul" }],
    ["  Rahul   Das ", { kind: "name", name: "Rahul Das" }],
    ["", { kind: "empty" }],
  ])("reads %j", (input, expected) => {
    expect(classifySearch(input)).toEqual(expected);
  });
});

describe("opt-out keywords (SPEC §3.4)", () => {
  const optOut = ["STOP", "UNSUBSCRIBE", "বন্ধ"];
  it.each(["STOP", "stop", " Stop! ", "Unsubscribe.", "বন্ধ।"])("matches %j", (text) => {
    expect(matchKeyword(text, optOut)).not.toBeNull();
  });
  it.each(["please stop", "don't stop me now", "STOPPED", ""])("ignores %j", (text) => {
    expect(matchKeyword(text, optOut)).toBeNull();
  });
  it("normalises case and punctuation", () => {
    expect(normaliseKeywordText("  yes!! ")).toBe("YES");
  });
});
