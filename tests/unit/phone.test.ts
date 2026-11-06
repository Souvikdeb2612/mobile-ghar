import { describe, expect, it } from "vitest";
import { formatMobile, maskMobile, maskPhonesInText, normaliseMobile, waIdToE164 } from "@/lib/phone";

describe("normaliseMobile (SPEC §6)", () => {
  it.each([
    ["9000012345", "+919000012345"],
    ["90000 12345", "+919000012345"],
    ["90000-12345", "+919000012345"],
    ["+91 90000 12345", "+919000012345"],
    ["+919000012345", "+919000012345"],
    ["919000012345", "+919000012345"],
    ["09000012345", "+919000012345"],
    ["(+91) 60000-12345", "+916000012345"],
  ])("accepts %s", (input, expected) => {
    expect(normaliseMobile(input)).toBe(expected);
  });

  it.each(["5000012345", "900001234", "90000123456", "+1 9000012345", "0091 9000012345", "abcdefghij", "", "  "])(
    "rejects %s",
    (input) => {
      expect(normaliseMobile(input)).toBeNull();
    },
  );

  it("reads numbers from spreadsheets", () => {
    expect(normaliseMobile(9000012345)).toBe("+919000012345");
    expect(normaliseMobile(919000012345)).toBe("+919000012345");
  });
});

describe("display and masking", () => {
  it("formats and masks", () => {
    expect(formatMobile("+919000012345")).toBe("+91 90000 12345");
    expect(maskMobile("+919000011234")).toBe("+91******1234");
  });

  it("masks numbers inside log lines", () => {
    const line = '{"to":"+919000012345","alt":"9000054321","n":12345}';
    expect(maskPhonesInText(line)).toBe('{"to":"+91******2345","alt":"+91******4321","n":12345}');
  });

  it("leaves IMEIs alone", () => {
    expect(maskPhonesInText("352099001761481")).toBe("352099001761481");
  });

  it("reads WhatsApp ids", () => {
    expect(waIdToE164("919000012345")).toBe("+919000012345");
    expect(waIdToE164("14155550123")).toBeNull();
  });
});
