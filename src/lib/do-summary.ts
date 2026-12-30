import { isPlainDate } from "./dates";

// Full-month replacement prevents retries and overlapping imports from adding counts.
export function parseMonthlyCounts(csv: string) {
  const lines = csv.trim().split(/\r?\n/);
  const month = csv.trim().slice(0,7);
  const days = new Date(Date.UTC(+month.slice(0,4), +month.slice(5), 0)).getUTCDate();
  if (lines.length !== days) throw Error("Expected a full month");
  return lines.map((line,i) => {
    const date = month + "-" + String(i+1).padStart(2,"0");
    if (!isPlainDate(date) || !line.startsWith(date + ",") || !/^\d{4}-\d\d-\d\d(,\d{1,6}){3}$/.test(line)) throw Error("Check dates and counts");
    const [gmail=0, cases=0, pending=0] = line.split(",").slice(1).map(Number);
    if (cases+pending > gmail) throw Error("Matched orders exceed Gmail orders");
    return {date,gmail,cases,pending};
  });
}
