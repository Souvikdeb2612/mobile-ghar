import { describe, expect, it } from "vitest";
import { brandMatcher, cleanAliases, findBrandInText, lenderKey, nameIndex } from "@/lib/list-match";
import { billTail, classifySearch } from "@/lib/search-query";

describe("lender names in Tally ledgers", () => {
  it("compares the core of a name", () => {
    expect(lenderKey("BAJAJ FINANCE LIMITED (DEBTOR)")).toBe(lenderKey("Bajaj Finance"));
    expect(lenderKey("TVS FINANCE LTD(DEBTOR)")).toBe("tvs finance");
    expect(lenderKey("CHOLA MANDALAM (DEBTORS)")).toBe("chola mandalam");
    expect(lenderKey("HDB Financial Services Pvt. Ltd.")).toBe("hdb financial services");
    expect(lenderKey("Bajaj Finance Ltd A/c")).toBe("bajaj finance");
  });

  it("finds a lender by its name or another name", () => {
    const index = nameIndex(
      [
        { id: 1, name: "Bajaj Finance", aliases: [] },
        { id: 2, name: "TVS Credit", aliases: ["TVS Finance"] },
      ],
      lenderKey,
    );
    expect(index.get(lenderKey("BAJAJ FINANCE LIMITED (DEBTOR)"))).toBe(1);
    expect(index.get(lenderKey("TVS FINANCE LTD(DEBTOR)"))).toBe(2);
    expect(index.get(lenderKey("SBI CURRENT A/C"))).toBeUndefined();
  });
});

describe("brands in item names", () => {
  const matcher = brandMatcher([
    { id: 1, name: "Samsung", aliases: ["SM-", "Galaxy"] },
    { id: 2, name: "Realme", aliases: ["RM", "RMX"] },
    { id: 3, name: "Apple", aliases: ["iPhone", "I Phone"] },
    { id: 4, name: "Google Pixel", aliases: ["Pixel"] },
    { id: 5, name: "Motorola", aliases: ["Moto"] },
    { id: 6, name: "Redmi", aliases: [] },
    { id: 7, name: "POCO", aliases: [] },
    { id: 8, name: "Vivo", aliases: [] },
  ]);

  it.each([
    ["SM-A176BXXX(A17 5G (6/128GB)", 1],
    ["SAMSUNG GALAXY M15", 1],
    ["RM C83 5G BLOOMING PURPLE (4+64)", 2],
    ["RMX3890 NARZO", 2],
    ["XXXX0HN/A IPHONE 16 128GB", 3],
    ["XXXX0HN/A I PHONE 16 128GB BLACK", 3],
    ["GLSP000000 PIXEL10A LAVENDER 256G", 4],
    ["MOTON70P11 MOTO EDGE 70 PRO", 5],
    ["REDMI 15A 5G AWESOME BLUE", 6],
    ["POCO C85x 5G 4/64", 7],
    ["Vivo V80 Sunrise", 8],
    ["Lava Smart 4", null],
    ["WARM BLANKET", null],
  ])("%s", (item, id) => {
    expect(findBrandInText(item, matcher)).toBe(id);
  });

  it("cleans up other names typed by the admin", () => {
    expect(cleanAliases([" SM- ", "galaxy", "Galaxy", "", "  "], (s) => s.toUpperCase())).toEqual(["SM-", "galaxy"]);
  });
});

describe("searching by bill number (SPEC §3.2)", () => {
  it("reads the number at the end of a bill number", () => {
    expect(billTail("MG/SIL/01234")).toBe("1234");
    expect(billTail("1234")).toBe("1234");
    expect(billTail("MG-0042")).toBe("42");
    expect(billTail("VC000123")).toBeNull();
    expect(billTail("0")).toBeNull();
    expect(classifySearch("1234")).toEqual({ kind: "code", code: "1234" });
  });
});
