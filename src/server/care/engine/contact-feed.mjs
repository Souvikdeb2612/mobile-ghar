// Only the authenticated owner's MCP route may read this projection.
export function contactFeed(rows, sender) {
  const phones = new Map();
  for (const { id, record } of rows) {
    const x = JSON.parse(record);
    if (x.consent !== true || !x.name || !/^\d{10}$/.test(x.phone)) continue;
    const phone = "91" + x.phone;
    const sent = Object.entries(x.jobs || {}).some(
      ([k, j]) =>
        k.startsWith(id + ":") &&
        /:(first|final|due|check)$/.test(k) &&
        j.transport === "direct-meta" &&
        j.result === "accepted" &&
        j.id &&
        j.phone === phone &&
        j.from === sender &&
        Date.parse(j.at) >= Date.parse("2026-12-30T06:43:58Z"),
    );
    if (!sent) continue;
    const name = x.name.trim().replace(/\s+/g, " ");
    if (!name || /^[=+@-]/.test(name)) continue;
    if (phones.has(phone) && phones.get(phone) !== name)
      phones.set(phone, null);
    else phones.set(phone, name);
  }
  return {
    contacts: [...phones]
      .filter(([, name]) => name)
      .map(([phone, name]) => ({ name, phone })),
  };
}
