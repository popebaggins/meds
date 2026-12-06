#!/usr/bin/env python3
"""
Pre-import filter for SIDEKICK side-effect associations (see extract_associations.py).

Drops associations whose phenotype text is an LLM extraction artifact rather
than a genuine adverse reaction -- typically pregnancy/contraindication/
drug-interaction context pulled from the wrong SPL section. Found by auditing
a sample against this project's current MedDRA effects: see issue #26 on the
GitHub tracker for the audit writeup and false-positive rate (~0.74% of a
7,543-row sample).

IMPORTANT: when running against the full dataset, re-run audit.py afterward
and spot-check a sample of SIDEKICK-only effects for new artifact patterns
this filter doesn't yet cover -- the pattern list below was derived from one
sample and is not guaranteed exhaustive. The first version of this filter
missed generic "<drug> exposure" phrasing (e.g. "Carbamazepine exposure")
because it only matched fetal/maternal-prefixed exposure language; broadened
to match any "exposure" after that was caught in testing.

Usage:
    python3 filter.py associations.json associations_filtered.json
"""

import json
import re
import sys

FILTER_PATTERNS = [
    # Pregnancy/fetal context (contraindications, not adverse effects)
    r'\b(fetal|maternal|pregnancy|pregnant|teratogenic)\b.*\b(exposure|history|effect)\b',
    r'\b(teratogenic|teratogenicity)\b',

    # Generic "exposure" phrasing (e.g. "Carbamazepine exposure", "Aggravated
    # by exposure to medication") -- drug-interaction/precaution context, not
    # adverse reactions, regardless of what precedes "exposure"
    r'\bexposure\b',

    # Medical/surgical history (contraindication context)
    r'\b(past|prior|previous|history of)\s+(surgical|surgery|hospitali|medical|hospital)',
    r'\bhistory\s+of\s+(recent\s+)?(hospitali|surgery|surgical)',

    # Contraindication/incompatibility language
    r'\bcontraindicated\b',
    r'\bincompatible\b.*\bwith\b',

    # Drug interaction context (not side effects)
    r'\b(concurrent|co[- ]?admin|co[- ]?prescription|combined|combined with)\b',
    r'\b(drug\s+interaction|interact(s|ion))\b',
]

COMPILED_FILTERS = [re.compile(p, re.IGNORECASE) for p in FILTER_PATTERNS]


def should_filter(effect_text):
    return any(regex.search(effect_text) for regex in COMPILED_FILTERS)


def filter_associations(input_path, output_path):
    with open(input_path) as f:
        assocs = json.load(f)

    before = len(assocs)
    filtered = [a for a in assocs if not should_filter(a["phenotype_name"])]
    after = len(filtered)

    with open(output_path, "w") as f:
        json.dump(filtered, f, indent=2)

    removed = before - after
    print(f"Filtered {removed} questionable associations ({100*removed/before:.2f}% of {before} total)")
    print(f"Retained {after} associations ({100*after/before:.2f}%)")
    return filtered


if __name__ == "__main__":
    if len(sys.argv) != 3:
        print(__doc__)
        sys.exit(1)
    filter_associations(sys.argv[1], sys.argv[2])
