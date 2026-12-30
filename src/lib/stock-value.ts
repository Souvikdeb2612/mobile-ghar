type Balance = { qty: number; value: number | null };

export function stockValue(items: Balance[]) {
  let paise = 0;
  let missing = 0;
  for (const item of items) {
    if (item.value === null) {
      missing++;
      continue;
    }
    paise += Math.round(item.value * 100) * (item.qty < 0 ? -1 : 1);
  }
  return { paise: missing && missing === items.length ? null : paise, missing };
}
