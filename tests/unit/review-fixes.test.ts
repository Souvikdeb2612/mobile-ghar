import { describe, expect, it } from "vitest";
import { safeRedirectPath } from "@/lib/safe-redirect";
import type { Template } from "@/server/services/templates";
import { offerParams, textByLabel, versionProblems } from "@/server/whatsapp/offers";

describe("redirect after sign-in", () => {
  it.each([
    ["/customers?x=1", "/customers?x=1"],
    ["/customers/12#purchase-3", "/customers/12#purchase-3"],
    ["/%5Cevil.com", "/%5Cevil.com"],
  ])("keeps same-site path %j", (input, expected) => {
    expect(safeRedirectPath(input)).toBe(expected);
  });

  it.each(["//evil.com", "/\\evil.com", "/\t/evil.com", "https://evil.com", "evil.com", "", null, "/\u0000"])("refuses %j", (input) => {
    expect(safeRedirectPath(input)).toBe("/");
  });
});

const template = (id: number, language: "en" | "hi", variables: Template["variables"]): Template =>
  ({ id, name: "offer", language, metaName: "offer", metaLanguageCode: language, category: "marketing", purpose: "offer", body: "", variables, headerType: "none", buttonText: null, active: true }) as Template;

describe("offer text in every language version", () => {
  const en = template(1, "en", [
    { source: "customer_name", label: "Name" },
    { source: "text", label: "Model" },
    { source: "text", label: "Offer" },
  ]);
  // The Hindi version puts the offer before the model.
  const hi = template(2, "hi", [
    { source: "customer_name", label: "Name" },
    { source: "text", label: "Offer" },
    { source: "text", label: "Model" },
  ]);

  it("fills each version by label, whatever the placeholder order", () => {
    const labels = textByLabel(en, { "2": "Galaxy S26", "3": "₹1,000 off" });
    const r = { name: "Rahul", latestPhone: null };
    expect(offerParams(en, r, labels)).toEqual(["Rahul", "Galaxy S26", "₹1,000 off"]);
    expect(offerParams(hi, r, labels)).toEqual(["Rahul", "₹1,000 off", "Galaxy S26"]);
    expect(versionProblems(en, [en, hi])).toEqual([]);
  });

  it("flags versions whose labels don't match", () => {
    const odd = template(3, "hi", [
      { source: "customer_name", label: "Name" },
      { source: "text", label: "Phone" },
      { source: "text", label: "Offer" },
    ]);
    expect(versionProblems(en, [en, odd])[0]).toMatch(/don't match/);
  });
});
