export function offsets(day) {
  const second = Number(day) === 2;
  return [
    ["first", second ? -3 : -2, "reminder"],
    ["final", second ? -2 : -1, "reminder"],
    ["due", 0, "reminder"],
    ["check", second ? 3 : 4, "check"],
  ];
}
export function reminderDates(month, day) {
  if (
    !/^20\d\d-(0[1-9]|1[0-2])$/.test(month) ||
    !Number.isInteger(+day) ||
    +day < 1 ||
    +day > 31
  )
    return [];
  const [year, m] = month.split("-").map(Number);
  const d = Math.min(+day, new Date(Date.UTC(year, m, 0)).getUTCDate());
  return offsets(day).map(([stage, n]) => ({
    stage,
    date: new Date(Date.UTC(year, m - 1, d + Number(n)))
      .toISOString()
      .slice(0, 10),
  }));
}
