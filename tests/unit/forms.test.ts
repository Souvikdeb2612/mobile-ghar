import { describe, expect, it } from "vitest";
import { customerSchema, purchaseSchema } from "@/lib/schemas";

const base = {
  billNo: "mg/26-27/1",
  purchaseDate: "2026-11-01",
  isPhone: "on",
  imei1: "35 209900 176148 1",
  amount: "15,999",
  paymentType: "cash",
};

describe("purchase form", () => {
  it("cleans values", () => {
    const v = purchaseSchema.parse(base);
    expect(v).toMatchObject({ billNo: "MG/26-27/1", imei1: "352099001761481", amount: 1599900, isPhone: true, paymentType: "cash" });
  });

  it("requires an IMEI for phones but not for other items", () => {
    expect(purchaseSchema.safeParse({ ...base, imei1: "" }).success).toBe(false);
    expect(purchaseSchema.safeParse({ ...base, imei1: "", isPhone: undefined }).success).toBe(true);
  });

  it("requires EMI details for finance", () => {
    const r = purchaseSchema.safeParse({ ...base, paymentType: "finance" });
    expect(r.success).toBe(false);
    const paths = r.error!.issues.map((i) => i.path.join("."));
    expect(paths).toEqual(expect.arrayContaining(["lenderId", "emiAmount", "tenureMonths", "firstDueDate"]));
    expect(
      purchaseSchema.safeParse({ ...base, paymentType: "finance", lenderId: "1", emiAmount: "2499", tenureMonths: "6", firstDueDate: "2026-12-01" })
        .success,
    ).toBe(true);
  });

  it("rejects a first EMI date before the purchase", () => {
    const r = purchaseSchema.safeParse({ ...base, paymentType: "finance", lenderId: "1", emiAmount: "2499", tenureMonths: "6", firstDueDate: "2026-10-01" });
    expect(r.error!.issues[0]!.path).toEqual(["firstDueDate"]);
  });
});

describe("customer form", () => {
  it("normalises the mobile and needs a source for offer consent", () => {
    expect(customerSchema.parse({ name: " Rahul  Das ", mobile: "90000 12345" })).toMatchObject({ name: "Rahul Das", mobile: "+919000012345", language: "en", offersOptIn: false });
    expect(customerSchema.safeParse({ name: "Rahul", mobile: "9000012345", offersOptIn: "on" }).success).toBe(false);
  });
});
