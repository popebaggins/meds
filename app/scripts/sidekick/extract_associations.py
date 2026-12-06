#!/usr/bin/env python3
"""
Extract side-effect associations (drug -> HPO phenotype) from SIDEKICK Turtle
(.ttl) files or chunks of them.

SIDEKICK (CC BY 4.0): https://github.com/bio-ontology-research-group/sidekick
Dataset: https://doi.org/10.5281/zenodo.17779317 (Sidekick_v1.ttl, ~160MB)

Each sk:SideEffect association block looks like:

    sk:assoc_<hash> a sio:SIO_000897,
            sk:SideEffect ;
        rdfs:label "Side effect of <drug> is <phenotype>" ;
        sk:hasSideEffect obo:HP_<id> ;
        sk:refersToDrug sk:ingredient_set_<n> ;
        ... .

This script regex-parses that structure rather than using a full RDF parser,
because the file is large and predicate order within a subject block is not
guaranteed by rdflib's serializer (observed to vary), so a block-scoped
regex search per predicate is more robust than a single fixed-order pattern.

Usage:
    python3 extract_associations.py 'path/to/*.ttl' output.json
"""

import re
import json
import glob
import sys

LABEL_RE = re.compile(r'rdfs:label "([^"]+)"')
HPO_RE = re.compile(r'sk:hasSideEffect (obo:HP_\d+)')
SET_RE = re.compile(r'sk:refersToDrug (sk:\S+?)\s*[;.]')
HEADER_RE = re.compile(r'^sk:assoc_(\w+) a sio:SIO_000897,')


def extract_from_text(text):
    results = []
    for block in re.split(r'\n\s*\n', text):
        header = HEADER_RE.match(block.strip())
        if not header or "sk:SideEffect" not in block:
            continue
        label_m = LABEL_RE.search(block)
        hpo_m = HPO_RE.search(block)
        if not (label_m and hpo_m):
            continue
        dm = re.match(r"^Side effect of (.+) is (.+)$", label_m.group(1))
        if not dm:
            continue
        drug_name, phenotype_name = dm.groups()
        set_m = SET_RE.search(block)
        results.append({
            "assoc": header.group(1),
            "ingredient_set": set_m.group(1) if set_m else None,
            "hpo_id": hpo_m.group(1),
            "drug_name": drug_name,
            "phenotype_name": phenotype_name,
        })
    return results


def main():
    if len(sys.argv) != 3:
        print(__doc__)
        sys.exit(1)
    glob_pattern, output_path = sys.argv[1], sys.argv[2]

    results = []
    for path in sorted(glob.glob(glob_pattern)):
        text = open(path, encoding="utf-8", errors="ignore").read()
        results.extend(extract_from_text(text))

    print(f"Extracted {len(results)} side-effect associations", file=sys.stderr)
    with open(output_path, "w") as f:
        json.dump(results, f, indent=2)


if __name__ == "__main__":
    main()
