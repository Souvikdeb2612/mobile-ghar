/**
 * Reward slabs (SPEC §3.5, §6). The first active slab, by minimum amount,
 * where min ≤ amount ≤ max. Slabs are set in whole rupees, so the amount is
 * compared in whole rupees too (₹19,999.50 falls in the ₹10,000–₹19,999 slab).
 * A slab with no maximum covers everything above its minimum.
 */
import { formatPaise } from "./money";

export type Slab = {
  id?: number;
  minPaise: number;
  maxPaise: number | null;
  rewardPaise: number;
  active: boolean;
};

export function wholeRupeesInPaise(amountPaise: number): number {
  return amountPaise - (amountPaise % 100);
}

export function findSlab<T extends Slab>(slabs: T[], amountPaise: number): T | null {
  const amount = wholeRupeesInPaise(amountPaise);
  const sorted = slabs.filter((s) => s.active).sort((a, b) => a.minPaise - b.minPaise);
  return sorted.find((s) => s.minPaise <= amount && (s.maxPaise === null || amount <= s.maxPaise)) ?? null;
}

export function describeSlab(s: Pick<Slab, "minPaise" | "maxPaise">): string {
  if (s.maxPaise === null) return `${formatPaise(s.minPaise)} and above`;
  return `${formatPaise(s.minPaise)} – ${formatPaise(s.maxPaise)}`;
}

/** Overlaps and other problems among active slabs, in plain English. */
export function slabProblems(slabs: Slab[]): string[] {
  const problems: string[] = [];
  const active = slabs.filter((s) => s.active).sort((a, b) => a.minPaise - b.minPaise);
  for (const s of active) {
    if (s.maxPaise !== null && s.maxPaise < s.minPaise) problems.push(`Slab ${describeSlab(s)} ends before it starts.`);
    if (s.rewardPaise <= 0) problems.push(`Slab ${describeSlab(s)} needs a voucher amount.`);
  }
  for (let i = 1; i < active.length; i++) {
    const prev = active[i - 1]!;
    const cur = active[i]!;
    if (prev.maxPaise === null || prev.maxPaise >= cur.minPaise) {
      problems.push(`Slabs ${describeSlab(prev)} and ${describeSlab(cur)} overlap.`);
    }
  }
  return problems;
}

export const DEFAULT_SLABS: Array<Omit<Slab, "id">> = [
  { minPaise: 10_000_00, maxPaise: 19_999_00, rewardPaise: 500_00, active: true },
  { minPaise: 20_000_00, maxPaise: 39_999_00, rewardPaise: 750_00, active: true },
  { minPaise: 40_000_00, maxPaise: 79_999_00, rewardPaise: 1_000_00, active: true },
  { minPaise: 80_000_00, maxPaise: 1_09_999_00, rewardPaise: 1_500_00, active: true },
  { minPaise: 1_10_000_00, maxPaise: 1_49_999_00, rewardPaise: 2_000_00, active: true },
  { minPaise: 1_50_000_00, maxPaise: 2_00_000_00, rewardPaise: 3_000_00, active: true },
  // SPEC §9 question 2, default until answered: ₹3,000 above ₹2,00,000.
  { minPaise: 2_00_001_00, maxPaise: null, rewardPaise: 3_000_00, active: true },
];
