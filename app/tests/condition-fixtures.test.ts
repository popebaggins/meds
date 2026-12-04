import { existsSync, readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";

const appDir = fileURLToPath(new URL("../", import.meta.url));
const seedPath = `${appDir}db/seed.sql`;
const fixturesPath = `${appDir}tests/condition_fixtures.json`;

interface ConditionPair {
  ingredient_id: string;
  ingredient_name: string;
  effect_id: string;
  effect_name: string;
}

interface ConditionFixtures {
  matched_pairs: ConditionPair[];
  documented_gaps: ConditionPair[];
  metadata: { total_condition_edges: number };
}

const fixtures: ConditionFixtures = JSON.parse(readFileSync(fixturesPath, "utf8"));
const seedExists = existsSync(seedPath);

function hasConditionEdge(seed: string, effectId: string, ingredientId: string): boolean {
  const pattern = new RegExp(`\\('effect:${effectId}',\\s*'drug:${ingredientId}',\\s*'condition',`);
  return pattern.test(seed);
}

describe.skipIf(!seedExists)("condition edges match known RxClass MED-RT pairs", () => {
  const seed = seedExists ? readFileSync(seedPath, "utf8") : "";

  it.each(fixtures.matched_pairs)(
    "$ingredient_name has a condition edge for $effect_name, sourced from MED-RT",
    ({ ingredient_id, effect_id }) => {
      expect(hasConditionEdge(seed, effect_id, ingredient_id)).toBe(true);
    },
  );

  it.each(fixtures.documented_gaps)(
    "$ingredient_name has no condition edge for $effect_name (documented MED-RT gap, see README)",
    ({ ingredient_id, effect_id }) => {
      expect(hasConditionEdge(seed, effect_id, ingredient_id)).toBe(false);
    },
  );

  it("has at least one condition edge overall", () => {
    expect(fixtures.metadata.total_condition_edges).toBeGreaterThan(0);
  });
});

if (!seedExists) {
  describe("condition edges match known RxClass MED-RT pairs", () => {
    it.skip(`skipped: ${seedPath} not found; run "npm run seed:build" with OnSIDES data in prototype/data-raw/csv first`, () => {});
  });
}
