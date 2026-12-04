import { existsSync, readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";

const appDir = fileURLToPath(new URL("../", import.meta.url));
const seedPath = `${appDir}db/seed.sql`;
const fixturesPath = `${appDir}tests/fixtures.json`;

interface FixturePair {
  ingredient_id: string;
  ingredient_name: string;
  effect_id: string;
  effect_name: string;
  weight: number;
}

interface Fixtures {
  sample_pairs: FixturePair[];
  metadata: { total_ingredients: number; total_effects: number; total_edges: number };
}

const fixtures: Fixtures = JSON.parse(readFileSync(fixturesPath, "utf8"));
const seedExists = existsSync(seedPath);

function edgeWeight(seed: string, src: string, dst: string): number | null {
  const pattern = new RegExp(
    `\\('${src}',\\s*'${dst}',\\s*'effect',\\s*(\\d+),`,
  );
  const match = seed.match(pattern);
  return match ? Number.parseInt(match[1], 10) : null;
}

describe.skipIf(!seedExists)("full data seed matches known fixture pairs", () => {
  const seed = seedExists ? readFileSync(seedPath, "utf8") : "";

  it.each(fixtures.sample_pairs)(
    "$ingredient_name -> $effect_name has weight $weight",
    ({ ingredient_id, effect_id, weight }) => {
      const actual = edgeWeight(seed, `drug:${ingredient_id}`, `effect:${effect_id}`);
      expect(actual).toBe(weight);
    },
  );

  it("fixture metadata totals are internally consistent", () => {
    expect(fixtures.metadata.total_ingredients).toBeGreaterThan(0);
    expect(fixtures.metadata.total_effects).toBeGreaterThan(0);
    expect(fixtures.metadata.total_edges).toBeGreaterThan(0);
  });
});

if (!seedExists) {
  describe("full data seed matches known fixture pairs", () => {
    it.skip(`skipped: ${seedPath} not found; run "npm run seed:build" with OnSIDES data in prototype/data-raw/csv first`, () => {});
  });
}
