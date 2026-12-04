#!/usr/bin/env python3
"""Build SQL files for the drug-to-effect sample graph."""

import json
from pathlib import Path

APP_DIR = Path(__file__).resolve().parents[1]
GRAPH_PATH = APP_DIR.parent / "prototype" / "data" / "graph.json"
SCHEMA_PATH = APP_DIR / "db" / "schema.sql"
SEED_PATH = APP_DIR / "db" / "seed.sql"


def sql_text(value: str) -> str:
    return "'" + value.replace("'", "''") + "'"


def main() -> None:
    graph = json.loads(GRAPH_PATH.read_text(encoding="utf-8"))
    nodes_by_id = {
        node["id"]: node
        for node in graph["nodes"]
        if node.get("type") in {"drug", "effect"}
    }
    edges = [
        edge
        for edge in graph["edges"]
        if edge.get("kind") == "effect"
        and edge.get("source") in nodes_by_id
        and edge.get("target") in nodes_by_id
        and nodes_by_id[edge["source"]]["type"] == "drug"
        and nodes_by_id[edge["target"]]["type"] == "effect"
    ]

    node_rows = []
    search_rows = []
    for node_id in sorted(nodes_by_id):
        node = nodes_by_id[node_id]
        node_rows.append(
            f"({sql_text(node_id)}, {sql_text(node['type'])}, {sql_text(node['label'])})"
        )
        if node["type"] == "drug":
            search_rows.append(
                f"({sql_text(node_id)}, {sql_text(node['label'])}, 'drug')"
            )
    edge_rows = [
        f"({sql_text(edge['source'])}, {sql_text(edge['target'])}, 'effect', "
        f"{int(edge['weight'])}, {sql_text(edge['src'])})"
        for edge in sorted(edges, key=lambda item: (item["source"], item["target"]))
    ]

    def insert_statements(table: str, columns: str, rows: list[str], row_limit: int) -> list[str]:
        statements = []
        batch = []
        batch_size = 0
        for row in rows:
            if batch and (len(batch) >= row_limit or batch_size + len(row) + 1 > 55_000):
                statements.append(f"INSERT INTO {table} ({columns}) VALUES " + ",".join(batch) + ";")
                batch = []
                batch_size = 0
            batch.append(row)
            batch_size += len(row) + 1
        if batch:
            statements.append(f"INSERT INTO {table} ({columns}) VALUES " + ",".join(batch) + ";")
        return statements

    lines = []
    lines.extend(insert_statements("nodes", "id, type, label", node_rows, 150))
    lines.extend(insert_statements("node_search", "id, label, type", search_rows, 150))
    lines.extend(insert_statements("edges", "src, dst, kind, weight, src_name", edge_rows, 100))

    SCHEMA_PATH.write_text(
        (APP_DIR / "db" / "schema.sql").read_text(encoding="utf-8"),
        encoding="utf-8",
    )
    SEED_PATH.write_text("\n".join(lines) + "\n", encoding="utf-8")
    drug_count = sum(node["type"] == "drug" for node in nodes_by_id.values())
    effect_count = sum(node["type"] == "effect" for node in nodes_by_id.values())
    print(
        f"Seed written: {drug_count} drugs, {effect_count} effects, "
        f"{len(edges)} effect edges ({drug_count + effect_count + len(edges) + drug_count} rows)."
    )
    print(f"Schema: {SCHEMA_PATH}")
    print(f"Seed: {SEED_PATH} ({SEED_PATH.stat().st_size:,} bytes)")


if __name__ == "__main__":
    main()
