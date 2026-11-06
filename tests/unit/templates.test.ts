import { describe, expect, it } from "vitest";
import { cleanParam, placeholders, promotionalWords, renderTemplate, templateProblems } from "@/lib/templates";

const reminderBody =
  "Hi {{1}}, this is a reminder from Mobile Ghar that the EMI of ₹{{2}} for your {{3}} with {{4}} is due on {{5}}. Thank you.";
const reminderVars = [
  { source: "customer_name" as const, label: "" },
  { source: "emi_amount" as const, label: "" },
  { source: "phone_model" as const, label: "" },
  { source: "lender" as const, label: "" },
  { source: "due_date" as const, label: "" },
];

describe("templates", () => {
  it("finds placeholders", () => {
    expect(placeholders(reminderBody)).toEqual([1, 2, 3, 4, 5]);
  });

  it("accepts the draft reminder", () => {
    expect(templateProblems(reminderBody, reminderVars, "utility")).toEqual([]);
  });

  it("keeps promotional wording out of reminders (CLAUDE.md guardrail)", () => {
    const body = `${reminderBody} Ask about our Diwali offer!`;
    expect(promotionalWords(body)).toContain("offer");
    expect(templateProblems(body, reminderVars, "utility").join(" ")).toMatch(/promotional/);
    expect(templateProblems("Hi {{1}}, big offer on {{2}}", [{ source: "customer_name", label: "" }, { source: "text", label: "" }], "marketing")).toEqual([]);
  });

  it("checks variables match placeholders", () => {
    expect(templateProblems(reminderBody, reminderVars.slice(0, 4), "utility").join(" ")).toMatch(/5 placeholders but 4/);
    expect(templateProblems("Hi {{1}} {{3}}", reminderVars.slice(0, 2), "utility").join(" ")).toMatch(/without gaps/);
    expect(templateProblems("Hi {{1}}", [{ source: "text", label: "" }], "utility").join(" ")).toMatch(/can't be used/);
  });

  it("renders previews and cleans parameters", () => {
    expect(renderTemplate("Hi {{1}}, due {{2}}", ["Rahul", "5 Dec 2026"])).toBe("Hi Rahul, due 5 Dec 2026");
    expect(cleanParam("Line one\nline two\t  end")).toBe("Line one line two end");
    expect(cleanParam("   ")).toBe("-");
  });
});
