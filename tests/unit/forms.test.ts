import { describe, expect, it } from "vitest";
import { customerSchema, emiTermsFromPurchase, purchaseSchema } from "@/lib/schemas";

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

  describe("EMIs paid in advance", () => {
    const finance = { ...base, paymentType: "finance", lenderId: "1", emiAmount: "2,375", tenureMonths: "10", firstDueDate: "2026-12-02" };

    it("count as paid when the amount paid is left empty", () => {
      const terms = emiTermsFromPurchase(purchaseSchema.parse({ ...finance, advanceEmis: "2" }));
      expect(terms).toMatchObject({ tenureMonths: 10, advanceEmis: 2, paidAmountPaise: 2_375_00 * 2 });
      expect(emiTermsFromPurchase(purchaseSchema.parse(finance))).toMatchObject({ advanceEmis: 0, paidAmountPaise: 0 });
    });

    it("must be fewer than the number of EMIs", () => {
      const r = purchaseSchema.safeParse({ ...finance, advanceEmis: "10" });
      expect(r.error!.issues.map((i) => i.path.join("."))).toEqual(["advanceEmis"]);
    });

    it("must be included in an amount paid that is entered", () => {
      const r = purchaseSchema.safeParse({ ...finance, advanceEmis: "2", paidAmount: "0" });
      expect(r.error!.issues.map((i) => i.path.join("."))).toEqual(["paidAmount"]);
      expect(purchaseSchema.safeParse({ ...finance, advanceEmis: "2", paidAmount: "7125" }).success).toBe(true);
    });
  });
});

describe("customer form", () => {
  it("normalises the mobile and needs a source for offer consent", () => {
    expect(customerSchema.parse({ name: " Rahul  Das ", mobile: "90000 12345" })).toMatchObject({ name: "Rahul Das", mobile: "+919000012345", language: "en", offersOptIn: false });
    expect(customerSchema.safeParse({ name: "Rahul", mobile: "9000012345", offersOptIn: "on" }).success).toBe(false);
  });

  it("starts without consent to EMI reminders, and needs a source for it", () => {
    expect(customerSchema.parse({ name: "Rahul", mobile: "9000012345" })).toMatchObject({ remindersOptIn: false });
    const missing = customerSchema.safeParse({ name: "Rahul", mobile: "9000012345", remindersOptIn: "on" });
    expect(missing.success).toBe(false);
    expect(missing.error?.issues[0]?.path).toEqual(["remindersOptInSource"]);
    expect(customerSchema.parse({ name: "Rahul", mobile: "9000012345", remindersOptIn: "on", remindersOptInSource: "Signed at counter" })).toMatchObject({
      remindersOptIn: true,
      remindersOptInSource: "Signed at counter",
    });
  });
});
