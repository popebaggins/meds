#!/usr/bin/env python3
"""
Audit SIDEKICK associations against this project's current MedDRA-derived
effects: coverage (how many of our drugs appear), overlap (exact label
matches, which validate both sources), and a rough false-positive estimate
using filter.py's artifact patterns.

Run this against the FULL dataset once it's downloaded -- the numbers in
issue #26 on the tracker are from a ~3.75% byte-range sample (network in the
investigating session couldn't fetch the full 160MB file in reasonable
time) and should be treated as directional, not final.

Usage:
    python3 audit.py associations.json path/to/local-d1.sqlite
"""

import json
import re
import sqlite3
import sys
from collections import defaultdict

sys.path.insert(0, __file__.rsplit("/", 1)[0])
from filter import should_filter  # noqa: E402


def get_meddra_effects(conn, drug_id):
    rows = conn.execute(
        """
        SELECT DISTINCT n.label FROM edges e
        JOIN nodes n ON e.dst = n.id
        WHERE e.src = ? AND e.kind = 'effect'
        """,
        (drug_id,),
    ).fetchall()
    return {row[0].lower().strip() for row in rows}


def main():
    if len(sys.argv) != 3:
        print(__doc__)
        sys.exit(1)
    assocs_path, db_path = sys.argv[1], sys.argv[2]

    with open(assocs_path) as f:
        sidekick = json.load(f)

    conn = sqlite3.connect(db_path)
    our_drugs = {
        row[1].lower().strip(): row[0]
        for row in conn.execute("SELECT id, label FROM nodes WHERE type='drug'")
    }
    total_drugs = len(our_drugs)

    by_drug = defaultdict(list)
    for r in sidekick:
        by_drug[r["drug_name"].lower().strip()].append(r)

    matched_drugs = 0
    perfect_matches = 0
    sidekick_only = 0
    meddra_only = 0
    questionable = 0
    examples = {"matches": [], "questionable": [], "meddra_only": []}

    for drug_name, assocs in by_drug.items():
        if drug_name not in our_drugs:
            continue
        drug_id = our_drugs[drug_name]
        meddra_effects = get_meddra_effects(conn, drug_id)
        matched_drugs += 1

        sidekick_labels = {a["phenotype_name"].lower().strip() for a in assocs}
        exact = sidekick_labels & meddra_effects
        sk_only = sidekick_labels - meddra_effects
        md_only = meddra_effects - sidekick_labels

        perfect_matches += len(exact)
        sidekick_only += len(sk_only)
        meddra_only += len(md_only)

        for e in sorted(exact)[:1]:
            if len(examples["matches"]) < 10:
                examples["matches"].append((drug_name, e))
        for e in sk_only:
            if should_filter(e):
                questionable += 1
                if len(examples["questionable"]) < 20:
                    examples["questionable"].append((drug_name, e))
        for e in sorted(md_only)[:1]:
            if len(examples["meddra_only"]) < 10:
                examples["meddra_only"].append((drug_name, e))

    conn.close()

    print("=" * 70)
    print("SIDEKICK DATA QUALITY AUDIT")
    print("=" * 70)
    print()
    print(f"Sample analyzed: {len(sidekick)} SIDEKICK associations")
    print(f"Drugs matched to project: {matched_drugs} / {total_drugs} "
          f"({100*matched_drugs/total_drugs:.1f}%)")
    print()
    print(f"Exact label matches (SIDEKICK <-> MedDRA): {perfect_matches}")
    print(f"SIDEKICK-only effects: {sidekick_only}")
    print(f"MedDRA-only effects (current graph): {meddra_only}")
    print()
    if sidekick_only:
        print(f"Questionable SIDEKICK-only effects (match filter.py patterns): "
              f"{questionable} ({100*questionable/sidekick_only:.1f}%)")
    print()
    print("Examples -- exact matches:")
    for drug, eff in examples["matches"]:
        print(f"  {drug:25} -> {eff}")
    print()
    print("Examples -- questionable (would be dropped by filter.py):")
    for drug, eff in examples["questionable"]:
        print(f"  {drug:25} -> {eff}")
    print()
    print("Examples -- MedDRA-only (not yet covered by SIDEKICK sample):")
    for drug, eff in examples["meddra_only"]:
        print(f"  {drug:25} -> {eff}")


if __name__ == "__main__":
    main()
