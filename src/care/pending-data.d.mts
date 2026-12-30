type Fields = Record<string, unknown>;
export function completeRecord(
  source: Fields,
  fields: Fields,
  owner: boolean,
): Fields;
export function preview(
  csv: string,
  all: Fields[],
): { x: Fields; status: string; row: number; reason: string }[];
export function keys(x: Fields): [string | null, string | null];
