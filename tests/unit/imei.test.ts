import { describe, expect, it } from "vitest";
import { formatImei, imeiProblem, isValidImei, luhnCheckDigit, luhnValid, normaliseImei } from "@/lib/imei";

describe("IMEI (SPEC §6)", () => {
  it("validates the Luhn check digit", () => {
    expect(isValidImei("352099001761481")).toBe(true);
    expect(isValidImei("352099001761482")).toBe(false);
    expect(luhnValid("79927398713")).toBe(true);
  });

  it("requires exactly 15 digits", () => {
    expect(isValidImei("35209900176148")).toBe(false);
    expect(isValidImei("3520990017614810")).toBe(false);
  });

  it("computes check digits", () => {
    expect(luhnCheckDigit("35209900176148")).toBe(1);
  });

  it("strips spaces and dashes, and shows groups", () => {
    expect(normaliseImei("35 209900 176148 1")).toBe("352099001761481");
    expect(normaliseImei("35-209900-176148-1")).toBe("352099001761481");
    expect(normaliseImei(352099001761481)).toBe("352099001761481");
    expect(formatImei("352099001761481")).toBe("35 209900 176148 1");
  });

  it("explains problems in plain words", () => {
    expect(imeiProblem("352099001761481")).toBeNull();
    expect(imeiProblem("")).toBe("IMEI is missing.");
    expect(imeiProblem("35209900176148")).toMatch(/15 digits/);
    expect(imeiProblem("35209900176148A")).toMatch(/digits only/);
    expect(imeiProblem("352099001761482")).toMatch(/check-digit/);
    expect(imeiProblem("3.52099E+14")).toMatch(/turned into a number/);
  });
});
