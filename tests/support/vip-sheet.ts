/**
 * A synthetic workbook laid out like the shop's VIP card sheet: instructions,
 * the card register ("VIP Customers": two merged title rows, a note, headers
 * on row 4, every pre-printed card listed with formulas for its expiry,
 * reward and status), the reward slabs and a summary. Fake data only.
 */
import ExcelJS from "exceljs";

export const VIP_HEADER = [
  "Card ID",
  "Customer Name",
  "Mobile Number",
  "First Bill No",
  "Issue Date",
  "Expiry (6 mo.)",
  "Next Phone Price",
  "Reward (Auto)",
  "Redeemed?",
  "Redeem Bill No",
  "Redeem Date",
  "Card Status",
  "Staff Check",
  "Notes",
] as const;

/** The columns staff type in; the sheet works out the rest. */
export type VipRow = Partial<Record<(typeof VIP_HEADER)[number], string | number | null>>;

/** The first card's row in the sheet. */
export const VIP_FIRST_ROW = 5;

const day = (iso: string) => new Date(`${iso}T00:00:00Z`);

export async function vipWorkbook(cards: VipRow[], unused = 40): Promise<Buffer> {
  const wb = new ExcelJS.Workbook();
  const start = wb.addWorksheet("START HERE");
  start.addRow(["TEST SHOP | VIP REWARDS"]);
  start.mergeCells("A1:H2");
  start.getCell("A4").value = "01 CARD INVENTORY";
  start.getCell("C4").value = "Every card number is listed. AVAILABLE = not issued.";

  const ws = wb.addWorksheet("VIP Customers");
  ws.getCell("A1").value = "TEST SHOP • VIP CUSTOMER REGISTER";
  ws.mergeCells("A1:N2");
  ws.getCell("A3").value = "BLUE = staff input | GREY = calculated";
  ws.mergeCells("A3:N3");
  ws.getRow(4).values = [...VIP_HEADER];
  const all: VipRow[] = [...cards, ...Array.from({ length: unused }, (_, i) => ({ "Card ID": `TV-${String(9000 + i)}` }))];
  all.forEach((c, i) => {
    const n = VIP_FIRST_ROW + i;
    const given = Boolean(c["Customer Name"]);
    ws.getRow(n).values = VIP_HEADER.map((h) => {
      const v = c[h] ?? null;
      if (h === "Expiry (6 mo.)") return { formula: `IF(ISNUMBER(E${n}),EDATE(E${n},6),"")`, result: "" };
      if (h === "Reward (Auto)") return { formula: `IF(G${n}="","",VLOOKUP(G${n},'Reward Slabs'!$A$5:$C$10,3,TRUE))`, result: "" };
      if (h === "Card Status") return { formula: `IF(B${n}="","AVAILABLE","ACTIVE")`, result: given ? "ACTIVE" : "AVAILABLE" };
      if (h === "Staff Check") return { formula: `IF(L${n}="AVAILABLE","NOT ISSUED","READY")`, result: given ? "READY" : "NOT ISSUED" };
      return typeof v === "string" && /^\d{4}-\d{2}-\d{2}$/.test(v) ? day(v) : v;
    }) as ExcelJS.CellValue[];
  });

  const slabs = wb.addWorksheet("Reward Slabs");
  slabs.addRow(["TEST SHOP | REWARD SLABS"]);
  slabs.addRow([]);
  slabs.addRow([]);
  slabs.addRow(["Minimum Price", "Maximum Price", "Discount ₹"]);
  slabs.addRow([10000, 19999, 500]);
  const summary = wb.addWorksheet("Status Summary");
  summary.addRow(["Metric", "Live total"]);
  summary.addRow(["Active", cards.length]);
  return Buffer.from(await wb.xlsx.writeBuffer());
}
