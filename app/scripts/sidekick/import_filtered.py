#!/usr/bin/env python3
"""
Import filtered SIDEKICK associations (see filter.py) into a D1 sqlite
database as new effect nodes/edges, keyed by matching drug name against
existing `nodes` rows of type 'drug'.

New effect nodes use the id scheme `effect:hpo:<HP_id>` (distinct from the
existing MedDRA `effect:<meddra_code>` scheme) so both can coexist during a
transition. Edges are tagged `src_name = 'SIDEKICK (filtered)'` for
provenance -- update that label if this stops being filtered-PoC data and
becomes a real tracked import.

This was exercised in issue #26 as a PoC against a handful of drugs with an
in-memory copy of the local dev database; re-verify against
tests/banned-content-checker.ts (currently static-file-only -- see issue #27
for extending it to cover database rows) before using this for anything
beyond local experimentation.

Usage:
    python3 import_filtered.py associations_filtered.json path/to/local-d1.sqlite [drug_name ...]

If no drug names are given, imports for every drug in the filtered
associations that matches an existing drug node.
"""

import json
import sqlite3
import sys
from collections import defaultdict


def main():
    if len(sys.argv) < 3:
        print(__doc__)
        sys.exit(1)
    assocs_path, db_path = sys.argv[1], sys.argv[2]
    only_drugs = {d.lower().strip() for d in sys.argv[3:]} or None

    with open(assocs_path) as f:
        assocs = json.load(f)

    conn = sqlite3.connect(db_path)
    our_drugs = {
        row[1].lower().strip(): row[0]
        for row in conn.execute("SELECT id, label FROM nodes WHERE type='drug'")
    }

    by_drug = defaultdict(list)
    for a in assocs:
        by_drug[a["drug_name"].lower().strip()].append(a)

    imported = 0
    for drug_name, drug_assocs in by_drug.items():
        if only_drugs and drug_name not in only_drugs:
            continue
        if drug_name not in our_drugs:
            continue
        drug_id = our_drugs[drug_name]

        for a in drug_assocs:
            effect_id = f"effect:hpo:{a['hpo_id'].split(':')[-1]}"
            conn.execute(
                "INSERT OR IGNORE INTO nodes (id, type, label) VALUES (?, 'effect', ?)",
                (effect_id, a["phenotype_name"]),
            )
            try:
                conn.execute(
                    "INSERT INTO edges (src, dst, kind, weight, src_name, boxed_warning) "
                    "VALUES (?, ?, 'effect', 1, 'SIDEKICK (filtered)', 0)",
                    (drug_id, effect_id),
                )
                imported += 1
            except sqlite3.IntegrityError:
                pass  # edge already exists

        print(f"{drug_name}: imported {len(drug_assocs)} edges")

    conn.commit()
    conn.close()
    print(f"\nTotal imported: {imported} edges")


if __name__ == "__main__":
    main()
