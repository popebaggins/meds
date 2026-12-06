import { existsSync, readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";

const appDir = fileURLToPath(new URL("../", import.meta.url));
const statsHtml = readFileSync(`${appDir}public/stats.html`, "utf8");
const indexHtml = readFileSync(`${appDir}public/index.html`, "utf8");
const statsPath = `${appDir}public/stats.json`;
const seedPath = `${appDir}db/seed.sql`;

interface Stats {
  totals: Record<string, number>;
  top_drugs: Array<{ id: string; label: string; effects: number }>;
  distribution: { p25: number; median: number; p75: number; max: number; buckets: Array<{ min: number; max: number | null; count: number }> };
}

describe("stats page wiring", () => {
  it("loads its script and frames counts as listed on labels, not how often", () => {
    expect(statsHtml).toContain('src="/stats.js"');
    expect(statsHtml).toContain("not how often");
    expect(statsHtml).toContain("not a measure of risk");
  });

  it("is linked from the graph page", () => {
    expect(indexHtml).toContain('href="/stats"');
  });
});

describe.skipIf(!existsSync(statsPath))("generated stats.json (requires npm run seed:build)", () => {
  const stats: Stats = existsSync(statsPath) ? JSON.parse(readFileSync(statsPath, "utf8")) : null!;

  it("ranks 20 drugs by listed effects, highest first", () => {
    expect(stats.top_drugs).toHaveLength(20);
    const counts = stats.top_drugs.map((drug) => drug.effects);
    expect(counts).toEqual([...counts].sort((a, b) => b - a));
    expect(stats.top_drugs.every((drug) => drug.id.startsWith("drug:"))).toBe(true);
  });

  it("has totals and a distribution that add up", () => {
    const { totals, distribution } = stats;
    expect(totals.drugs_with_listed_effects + totals.drugs_with_no_listed_effects).toBe(totals.drugs);
    expect(distribution.buckets.reduce((sum, bucket) => sum + bucket.count, 0)).toBe(totals.drugs_with_listed_effects);
    expect(distribution.p25).toBeLessThanOrEqual(distribution.median);
    expect(distribution.median).toBeLessThanOrEqual(distribution.p75);
    expect(distribution.max).toBe(stats.top_drugs[0].effects);
  });

  it.skipIf(!existsSync(seedPath))("matches the effect edges in db/seed.sql for the top drugs", () => {
    const seed = readFileSync(seedPath, "utf8");
    for (const drug of stats.top_drugs.slice(0, 3)) {
      const edges = seed.match(new RegExp(`\\('${drug.id}',\\s*'effect:[^']+',\\s*'effect',`, "g")) ?? [];
      expect(edges.length).toBe(drug.effects);
    }
  });
});

if (!existsSync(statsPath)) {
  describe("generated stats.json (requires npm run seed:build)", () => {
    it.skip(`skipped: ${statsPath} not found; run "npm run seed:build" first`, () => {});
  });
}
