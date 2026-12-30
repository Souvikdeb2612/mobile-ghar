export function processCare(
  rows: unknown[],
  input: unknown,
): Promise<{
  reply: unknown;
  writes: { kind: string; id: string; branch: string; record: string }[];
}>;
