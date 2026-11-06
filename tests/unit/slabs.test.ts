import { describe, expect, it } from "vitest";
import { DEFAULT_SLABS, findSlab, slabProblems } from "@/lib/slabs";

const rupees = (r: number) => Math.round(r * 100);
const reward = (amountRupees: number) => findSlab(DEFAULT_SLABS, rupees(amountRupees))?.rewardPaise ?? null;

describe("reward slabs (SPEC §3.5, §9 Q2)", () => {
  it.each([
    [9_999, null],
    [9_999.99, null],
    [10_000, 500],
    [19_999, 500],
    [19_999.5, 500],
    [20_000, 750],
    [39_999, 750],
    [40_000, 1_000],
    [79_999, 1_000],
    [80_000, 1_500],
    [1_09_999, 1_500],
    [1_10_000, 2_000],
    [1_49_999, 2_000],
    [1_50_000, 3_000],
    [2_00_000, 3_000],
    [2_00_000.5, 3_000],
    [2_00_001, 3_000],
    [5_00_000, 3_000],
  ])("₹%s earns %s", (amount, expected) => {
    expect(reward(amount)).toBe(expected === null ? null : rupees(expected));
  });

  it("ignores inactive slabs", () => {
    const slabs = DEFAULT_SLABS.map((s) => ({ ...s, active: s.minPaise !== rupees(10_000) }));
    expect(findSlab(slabs, rupees(15_000))).toBeNull();
  });

  it("the defaults don't overlap", () => {
    expect(slabProblems(DEFAULT_SLABS)).toEqual([]);
  });

  it("spots overlaps", () => {
    const slabs = [
      { minPaise: rupees(10_000), maxPaise: rupees(20_000), rewardPaise: rupees(500), active: true },
      { minPaise: rupees(20_000), maxPaise: null, rewardPaise: rupees(750), active: true },
    ];
    expect(slabProblems(slabs)[0]).toMatch(/overlap/);
  });
});
