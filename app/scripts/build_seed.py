#!/usr/bin/env python3
"""Build full OnSIDES + RxNorm graph SQL files for D1 import.

Builds nodes (drugs + effects), edges (drug->effect weighted by distinct US labels),
and FTS5 search index. Generates import script with staged batching (≤100k rows/day)
and resume capability.

Usage:
  python3 build_seed.py
"""

import csv
import json
from collections import defaultdict
from pathlib import Path

APP_DIR = Path(__file__).resolve().parents[1]
CSV_DIR = APP_DIR.parent / "prototype" / "data-raw" / "csv"
SCHEMA_PATH = APP_DIR / "db" / "schema.sql"
SEED_PATH = APP_DIR / "db" / "seed.sql"
IMPORT_DIR = APP_DIR / "db" / "import"
IMPORT_MANIFEST_PATH = IMPORT_DIR / "manifest.json"
FIXTURES_PATH = APP_DIR / "tests" / "fixtures.json"
WRITES_PER_DAY = 100_000


def sql_text(value: str) -> str:
    return "'" + value.replace("'", "''") + "'"


def csv_rows(filename: str):
    """Stream CSV rows as dicts."""
    with (CSV_DIR / filename).open(newline="", encoding="utf-8-sig") as handle:
        yield from csv.DictReader(handle)


def build_ingredient_effects() -> dict[str, dict]:
    """Build drug -> effect mapping with distinct US label counts.

    product_adverse_effect.csv has multiple rows per (label, effect) pair
    (one per text mention), so label IDs must be deduplicated per
    (ingredient, effect) before counting, mirroring
    prototype/build_data.py's collect_edges.

    Returns: {ingredient_id: {effect_meddra_id: count_of_distinct_us_labels}}
    """
    # Build product -> ingredients mapping
    product_ingredients: dict[str, set[str]] = defaultdict(set)
    for row in csv_rows("vocab_rxnorm_ingredient_to_product.csv"):
        product_ingredients[row["product_id"]].add(row["ingredient_id"])

    # Build label -> products mapping (for US labels only)
    label_products: dict[str, set[str]] = defaultdict(set)
    for row in csv_rows("product_to_rxnorm.csv"):
        label_products[row["label_id"]].add(row["rxnorm_product_id"])

    us_label_ids = set()
    for row in csv_rows("product_label.csv"):
        if row["source"] == "US":
            us_label_ids.add(row["label_id"])

    # For each US label, build label -> ingredients mapping
    label_ingredients: dict[str, set[str]] = {}
    for label_id in us_label_ids:
        ingredients = set()
        for product_id in label_products.get(label_id, ()):
            ingredients.update(product_ingredients.get(product_id, ()))
        if ingredients:
            label_ingredients[label_id] = ingredients

    # Collect distinct labels per (ingredient, effect) pair, then count them.
    ingredient_effect_labels: dict[str, dict[str, set[str]]] = defaultdict(lambda: defaultdict(set))
    for row in csv_rows("product_adverse_effect.csv"):
        label_id = row.get("product_label_id")
        effect_id = row.get("effect_meddra_id")

        if not label_id or not effect_id or label_id not in label_ingredients:
            continue

        for ingredient_id in label_ingredients[label_id]:
            ingredient_effect_labels[ingredient_id][effect_id].add(label_id)

    ingredient_effects: dict[str, dict[str, int]] = {
        ingredient_id: {effect_id: len(labels) for effect_id, labels in effects.items()}
        for ingredient_id, effects in ingredient_effect_labels.items()
    }
    return ingredient_effects


def build_boxed_warning_pairs(ingredient_ids: set[str]) -> set[tuple[str, str]]:
    """Find (ingredient_id, effect_meddra_id) pairs flagged with boxed warning."""
    product_ingredients: dict[str, set[str]] = defaultdict(set)
    for row in csv_rows("vocab_rxnorm_ingredient_to_product.csv"):
        if row["ingredient_id"] in ingredient_ids:
            product_ingredients[row["product_id"]].add(row["ingredient_id"])

    label_products: dict[str, set[str]] = defaultdict(set)
    for row in csv_rows("product_to_rxnorm.csv"):
        if row["rxnorm_product_id"] in product_ingredients:
            label_products[row["label_id"]].add(row["rxnorm_product_id"])

    us_labels = set()
    for row in csv_rows("product_label.csv"):
        if row["source"] == "US" and row["label_id"] in label_products:
            us_labels.add(row["label_id"])

    label_ingredients: dict[str, set[str]] = {}
    for label_id in us_labels:
        found: set[str] = set()
        for product_id in label_products.get(label_id, ()):
            found.update(product_ingredients.get(product_id, ()))
        if found:
            label_ingredients[label_id] = found

    pairs: set[tuple[str, str]] = set()
    for row in csv_rows("product_adverse_effect.csv"):
        if row.get("label_section") != "BW":
            continue
        label_id = row.get("product_label_id")
        effect_id = row.get("effect_meddra_id")
        if not label_id or not effect_id:
            continue
        ingredients_for_label = label_ingredients.get(label_id)
        if not ingredients_for_label:
            continue
        for ingredient_id in ingredients_for_label:
            pairs.add((ingredient_id, effect_id))
    return pairs


def insert_statements(
    table: str, columns: str, rows: list[str], row_limit: int
) -> list[tuple[str, int]]:
    """Split rows into INSERT statements respecting row_limit and 55KB size limit.

    Returns (statement, row_count) pairs so callers can do exact write
    accounting instead of re-parsing the generated SQL text.
    """
    statements: list[tuple[str, int]] = []
    batch: list[str] = []
    batch_size = 0
    for row in rows:
        if batch and (len(batch) >= row_limit or batch_size + len(row) + 1 > 55_000):
            statements.append((f"INSERT INTO {table} ({columns}) VALUES " + ",".join(batch) + ";", len(batch)))
            batch = []
            batch_size = 0
        batch.append(row)
        batch_size += len(row) + 1
    if batch:
        statements.append((f"INSERT INTO {table} ({columns}) VALUES " + ",".join(batch) + ";", len(batch)))
    return statements


# Conservative per-row D1 write accounting: a row write plus its index
# entries. nodes has an implicit PK index (TEXT PRIMARY KEY), edges has no
# PK but two secondary indexes (edges_src_idx, edges_dst_idx), and
# node_search (FTS5) is charged the same as a plain indexed table since its
# exact shadow-table write cost isn't published. This is a modeling
# estimate, not a measurement of billed writes (see prototype/cost/RESULTS.md);
# verify against remote `rows_written` metadata before relying on it exactly.
WRITE_WEIGHT = {"nodes": 2, "node_search": 2, "edges": 3}


def write_staged_import(
    table_statements: list[tuple[str, list[tuple[str, int]]]],
) -> tuple[int, int]:
    """Split statements into separate per-day files, each ≤100k estimated writes.

    table_statements is an ordered list of (table_name, [(statement, row_count), ...]),
    processed in order so nodes load before the edges that reference them.
    Writes db/import/day-N.sql per day and db/import/manifest.json describing
    the batches, so a resumable runner can track which day comes next.
    """
    IMPORT_DIR.mkdir(parents=True, exist_ok=True)
    for existing in IMPORT_DIR.glob("day-*.sql"):
        existing.unlink()

    days: list[list[str]] = [[]]
    day_writes: list[int] = [0]
    total_writes = 0

    for table, statements in table_statements:
        weight = WRITE_WEIGHT[table]
        for statement, row_count in statements:
            stmt_writes = row_count * weight
            if days[-1] and day_writes[-1] + stmt_writes > WRITES_PER_DAY:
                days.append([])
                day_writes.append(0)
            days[-1].append(statement)
            day_writes[-1] += stmt_writes
            total_writes += stmt_writes

    manifest = {"writes_per_day_limit": WRITES_PER_DAY, "total_estimated_writes": total_writes, "days": []}
    for index, (stmts, writes) in enumerate(zip(days, day_writes), start=1):
        file_name = f"day-{index:02d}.sql"
        (IMPORT_DIR / file_name).write_text("\n".join(stmts) + "\n", encoding="utf-8")
        manifest["days"].append({"day": index, "file": file_name, "estimated_writes": writes})

    IMPORT_MANIFEST_PATH.write_text(json.dumps(manifest, indent=2) + "\n", encoding="utf-8")
    return len(days), total_writes


def write_fixtures(
    ingredient_map: dict[str, str],
    effect_map: dict[str, str],
    ingredient_effects: dict[str, dict],
    connected_effect_count: int,
) -> None:
    """Write a fixture file for testing known drug-effect pairs and weights."""
    fixtures = {
        "sample_pairs": [],
        "metadata": {
            "total_ingredients": len(ingredient_map),
            "total_effects": connected_effect_count,
            "total_edges": sum(len(effects) for effects in ingredient_effects.values()),
        },
    }

    # Well-known drugs, looked up by name from the ingredient vocabulary
    # (not hardcoded IDs, since RxNorm IDs are arbitrary and easy to mismatch).
    wanted_names = {"metformin", "ibuprofen", "lisinopril", "aspirin"}
    name_to_id = {name.lower(): ing_id for ing_id, name in ingredient_map.items()}
    well_known_ingredients = {
        name_to_id[name]: name for name in wanted_names if name in name_to_id
    }

    for ing_id, ing_name in sorted(well_known_ingredients.items(), key=lambda x: x[1]):
        if ing_id in ingredient_effects:
            effects = ingredient_effects[ing_id]
            # Take top 3 effects by weight
            top_effects = sorted(effects.items(), key=lambda x: x[1], reverse=True)[:3]
            for eff_id, weight in top_effects:
                eff_name = effect_map.get(eff_id, f"effect:{eff_id}")
                fixtures["sample_pairs"].append(
                    {
                        "ingredient_id": ing_id,
                        "ingredient_name": ing_name,
                        "effect_id": eff_id,
                        "effect_name": eff_name,
                        "weight": weight,
                    }
                )

    FIXTURES_PATH.write_text(json.dumps(fixtures, indent=2), encoding="utf-8")


def main() -> None:
    print("Building full OnSIDES + RxNorm graph...")

    # Load all vocabularies
    print("Loading ingredient vocabulary...")
    ingredient_map: dict[str, str] = {}
    for row in csv_rows("vocab_rxnorm_ingredient.csv"):
        ingredient_map[row["rxnorm_id"]] = row["rxnorm_name"]

    print("Loading effect vocabulary...")
    effect_map: dict[str, str] = {}
    for row in csv_rows("vocab_meddra_adverse_effect.csv"):
        effect_map[row["meddra_id"]] = row["meddra_name"]

    # Build weighted drug-effect graph
    print("Building weighted drug-effect mapping...")
    ingredient_effects = build_ingredient_effects()

    ingredient_ids = set(ingredient_map.keys())
    print(f"Found {len(ingredient_ids)} ingredients with effects")
    print(f"Building boxed warning pairs...")
    bw_pairs = build_boxed_warning_pairs(ingredient_ids)

    # Build node rows
    print("Generating node SQL...")
    node_rows = []
    for ing_id in sorted(ingredient_map.keys()):
        node_rows.append(
            f"({sql_text(f'drug:{ing_id}')}, 'drug', {sql_text(ingredient_map[ing_id])})"
        )

    effect_ids = set()
    for effects in ingredient_effects.values():
        effect_ids.update(effects.keys())

    for eff_id in sorted(effect_ids):
        node_rows.append(
            f"({sql_text(f'effect:{eff_id}')}, 'effect', {sql_text(effect_map.get(eff_id, f'Effect {eff_id}'))})"
        )

    # Build search rows (drugs only)
    print("Generating search index SQL...")
    search_rows = []
    for ing_id in sorted(ingredient_map.keys()):
        search_rows.append(
            f"({sql_text(f'drug:{ing_id}')}, {sql_text(ingredient_map[ing_id])}, 'drug')"
        )

    # Build edge rows
    print("Generating edge SQL...")
    edge_rows = []
    for ing_id in sorted(ingredient_effects.keys()):
        for eff_id, weight in ingredient_effects[ing_id].items():
            is_bw = 1 if (ing_id, eff_id) in bw_pairs else 0
            edge_rows.append(
                f"({sql_text(f'drug:{ing_id}')}, {sql_text(f'effect:{eff_id}')}, 'effect', "
                f"{int(weight)}, {sql_text(ingredient_map[ing_id])}, {is_bw})"
            )

    # Generate insert statements
    print("Batching SQL statements...")
    node_stmts = insert_statements("nodes", "id, type, label", node_rows, 150)
    search_stmts = insert_statements("node_search", "id, label, type", search_rows, 150)
    edge_stmts = insert_statements(
        "edges", "src, dst, kind, weight, src_name, boxed_warning", edge_rows, 100
    )

    # Write monolithic seed (for local testing; local D1 has no daily write cap)
    print("Writing seed SQL...")
    seed_lines = [stmt for stmt, _ in node_stmts + search_stmts + edge_stmts]
    SEED_PATH.write_text("\n".join(seed_lines) + "\n", encoding="utf-8")

    # Write staged import files (for remote D1 with its 100k writes/day free-plan limit)
    print("Writing staged import files...")
    num_days, total_writes = write_staged_import(
        [("nodes", node_stmts), ("node_search", search_stmts), ("edges", edge_stmts)]
    )

    bw_flagged_pairs = {
        (ing_id, eff_id)
        for ing_id, effects in ingredient_effects.items()
        for eff_id in effects.keys()
        if (ing_id, eff_id) in bw_pairs
    }

    # Write fixtures
    print("Writing test fixtures...")
    write_fixtures(ingredient_map, effect_map, ingredient_effects, len(effect_ids))

    # Summary
    total_edges = sum(len(effects) for effects in ingredient_effects.values())
    print()
    print(f"✓ Seed written: {len(ingredient_map)} drugs, {len(effect_ids)} effects, {total_edges} edges")
    print(f"✓ Estimated writes: {total_writes:,} ({num_days} days on free plan)")
    print(f"✓ Boxed-warning edges: {len(bw_flagged_pairs)} of {total_edges}")
    print(f"  Schema: {SCHEMA_PATH}")
    print(f"  Seed (local): {SEED_PATH} ({SEED_PATH.stat().st_size / 1024 / 1024:.1f} MB)")
    print(f"  Import (staged): {IMPORT_DIR} ({num_days} day file(s), manifest at {IMPORT_MANIFEST_PATH})")
    print(f"  Test fixtures: {FIXTURES_PATH}")


if __name__ == "__main__":
    main()
