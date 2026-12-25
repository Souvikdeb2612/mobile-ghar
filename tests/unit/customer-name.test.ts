import { describe, expect, it } from "vitest";
import { customerLabel, NAME_NOT_ADDED } from "@/lib/customer-name";

describe("customerLabel", () => {
  it("shows the name, or that it isn't added yet", () => {
    expect(customerLabel("Test Buyer")).toBe("Test Buyer");
    expect(customerLabel(null)).toBe(NAME_NOT_ADDED);
    expect(NAME_NOT_ADDED).toBe("Name not added");
  });
});
