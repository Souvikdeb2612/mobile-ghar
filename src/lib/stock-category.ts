export const stockTabs = {
  phones: "Mobile phones",
  accessories: "Accessories",
  parts: "Parts ledger",
  other: "Other",
  all: "All available",
  negative: "Negative balances",
} as const;

// Check both fields before matching brands: a Pixel case is not a Pixel phone.
export function stockCategory({name, group}: {name: string; group: string}) {
  const text = (group + " " + name).replace(/[_-]/g, " ");
  if (/\b(?:spares?|parts?|lcd|digitizer|motherboard|pcb|flex cable|charging (?:port|board|jack)|screen assembly|display combo|ringer|back panel|replacement battery|camera module)\b/i.test(text) || /^(?:display|touch|mobile battery|repair)$/i.test(group.trim())) return "parts";
  if (/\b(?:claims?|inverter|printer|tablet|tab|pad|ipad|laptop|tv|ups|stationery|appliances?)\b/i.test(text) || /150ah/i.test(name)) return "other";
  if (/\b(?:ac+es+or(?:y|ies)|boat|buds?|earbuds?|airdopes|airpods|headsets?|earphones?|headphones?|neckbands?|speakers?|covers?|cases?|glass|tempered|protectors?|guards?|chargers?|charging|ad[ao]pt[eo]rs?|cables?|power\s*banks?|smart\s*watch|watch|bands?|batter(?:y|ies)|memory cards?|pendrives?|otg|tws|bluetooth|enco|earpods?|holders?)\b|\b(?:buds|watch|airpods)\d/i.test(text)) return "accessories";
  if (/^(?:apple|i\s*phone|google|nokia|techno|tecno|itel|lava|motorola|nothing|oppo|poco|realme|redmi|samsung|vivo|oneplus|iqoo|xiaomi|infinix|hmd|honor|mi)(?:\s+mobiles?)?$/i.test(group.trim())) return "phones";
  if (/\b(?:mobiles?|smartphones?|handsets?|i\s*phone|phone|pixel|hmd|iqoo|galaxy|redmi|poco|oppo|vivo|realme|moto|nokia|oneplus|samsung|tecno|itel|lava|infinix|honor|shark)\s*\(?\s*(?:[a-z]{0,5}\d|[a-z]+\s+\d)|\b[45]g\b.*\d+\s*(?:gb|\/|\+)/i.test(name) || /^(?:mobile phones?|mobiles?|smartphones?|handsets?)$/i.test(group.trim())) return "phones";
  return "other";
}

export function stockVisible(item: {name:string; group:string; qty:number}, tab: keyof typeof stockTabs) {
  if (tab === "negative") return item.qty < 0;
  return item.qty > 0 && (tab === "all" || stockCategory(item) === tab);
}
