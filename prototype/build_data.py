#!/usr/bin/env python3
"""Build a small, disposable OnSIDES / RxClass graph for the UI prototype."""

import csv
import hashlib
import json
import os
import sqlite3
import tempfile
import urllib.error
import urllib.parse
import urllib.request
from collections import defaultdict
from pathlib import Path

ROOT = Path(__file__).resolve().parent
CSV_DIR = ROOT / "data-raw" / "csv"
DATA_DIR = ROOT / "data"
CACHE_DIR = DATA_DIR / "cache"
OUTPUT = DATA_DIR / "graph.json"

SEED_NAMES = [
    "metformin", "lisinopril", "atorvastatin", "sertraline", "ibuprofen",
    "metoclopramide", "ondansetron", "prednisone", "amoxicillin", "omeprazole",
    "gabapentin", "amlodipine", "losartan", "tramadol", "promethazine",
    "loratadine", "diphenhydramine", "simvastatin", "warfarin", "furosemide",
    "levothyroxine", "pantoprazole", "azithromycin", "hydrochlorothiazide",
    "fluoxetine", "naproxen", "cetirizine", "carvedilol", "clopidogrel",
    "escitalopram", "duloxetine", "citalopram", "doxycycline", "meloxicam",
    "famotidine", "rosuvastatin", "metoprolol", "insulin glargine", "albuterol",
    "amitriptyline",
]


def csv_rows(filename):
    with (CSV_DIR / filename).open(newline="", encoding="utf-8-sig") as handle:
        yield from csv.DictReader(handle)


def cached_json(url):
    CACHE_DIR.mkdir(parents=True, exist_ok=True)
    filename = hashlib.sha256(url.encode("utf-8")).hexdigest() + ".json"
    response_path = CACHE_DIR / filename
    if response_path.exists():
        try:
            return json.loads(response_path.read_text(encoding="utf-8"))
        except (UnicodeDecodeError, json.JSONDecodeError):
            return {}

    request = urllib.request.Request(url, headers={"User-Agent": "OnSIDES graph prototype/1.0"})
    try:
        with urllib.request.urlopen(request, timeout=30) as response:
            body = response.read()
    except urllib.error.HTTPError as error:
        body = error.read()
        response_path.write_bytes(body)
        (CACHE_DIR / (filename + ".url.txt")).write_text(url + "\n", encoding="utf-8")
        print(f"RxClass HTTP {error.code}: {url}")
        return {}
    except (urllib.error.URLError, TimeoutError) as error:
        print(f"RxClass request failed: {url} ({error})")
        return {}

    response_path.write_bytes(body)
    (CACHE_DIR / (filename + ".url.txt")).write_text(url + "\n", encoding="utf-8")
    try:
        return json.loads(body.decode("utf-8"))
    except (UnicodeDecodeError, json.JSONDecodeError):
        return {}


def rxclass_url(endpoint, params):
    return "https://rxnav.nlm.nih.gov/REST/rxclass/" + endpoint + "?" + urllib.parse.urlencode(params)


def med_name_key(name):
    return " ".join((name or "").split()).casefold()


def collect_edges(ingredient_ids, label_ingredients):
    """Count distinct US labels per ingredient/effect without retaining all pairs in RAM."""
    if not ingredient_ids:
        return {}

    with tempfile.TemporaryDirectory(prefix="graph-build-", dir=CACHE_DIR) as temporary:
        db = sqlite3.connect(str(Path(temporary) / "labels.sqlite"))
        db.execute(
            "CREATE TABLE mentions (ingredient TEXT, effect TEXT, label TEXT, "
            "PRIMARY KEY (ingredient, effect, label)) WITHOUT ROWID"
        )
        batch = []
        for row in csv_rows("product_adverse_effect.csv"):
            label_id = row["product_label_id"]
            if label_id not in label_ingredients:
                continue
            effect_id = row["effect_meddra_id"]
            if not effect_id:
                continue
            for ingredient_id in label_ingredients[label_id]:
                if ingredient_id in ingredient_ids:
                    batch.append((ingredient_id, effect_id, label_id))
            if len(batch) >= 20_000:
                db.executemany("INSERT OR IGNORE INTO mentions VALUES (?, ?, ?)", batch)
                batch.clear()
        if batch:
            db.executemany("INSERT OR IGNORE INTO mentions VALUES (?, ?, ?)", batch)
        db.commit()
        counts = {
            (ingredient_id, effect_id): count
            for ingredient_id, effect_id, count in db.execute(
                "SELECT ingredient, effect, COUNT(*) FROM mentions GROUP BY ingredient, effect"
            )
        }
        db.close()
        return counts


def main():
    DATA_DIR.mkdir(parents=True, exist_ok=True)
    CACHE_DIR.mkdir(parents=True, exist_ok=True)

    ingredients = {}
    exact_names = defaultdict(list)
    for row in csv_rows("vocab_rxnorm_ingredient.csv"):
        if row.get("rxnorm_term_type") != "Ingredient":
            continue
        ingredients[row["rxnorm_id"]] = row["rxnorm_name"]
        exact_names[row["rxnorm_name"].strip().casefold()].append(row["rxnorm_id"])

    seed_ids = {}
    for name in SEED_NAMES:
        matches = exact_names.get(name.casefold(), [])
        if matches:
            seed_ids[matches[0]] = ingredients[matches[0]]

    product_ingredients = defaultdict(set)
    for row in csv_rows("vocab_rxnorm_ingredient_to_product.csv"):
        if row["ingredient_id"] in ingredients:
            product_ingredients[row["product_id"]].add(row["ingredient_id"])

    label_products = defaultdict(set)
    for row in csv_rows("product_to_rxnorm.csv"):
        label_products[row["label_id"]].add(row["rxnorm_product_id"])

    us_labels = set()
    for row in csv_rows("product_label.csv"):
        if row["source"] == "US":
            us_labels.add(row["label_id"])

    label_ingredients = {}
    onsides_ingredients = set()
    for label_id in us_labels:
        found = set()
        for product_id in label_products.get(label_id, ()):
            found.update(product_ingredients.get(product_id, ()))
        if found:
            label_ingredients[label_id] = found
            onsides_ingredients.update(found)

    seed_ids = {ingredient_id: name for ingredient_id, name in seed_ids.items() if ingredient_id in onsides_ingredients}
    if not seed_ids:
        raise SystemExit("None of the configured seed ingredients have a US OnSIDES label mapping.")

    seed_edges = collect_edges(set(seed_ids), label_ingredients)
    meddra_names = {}
    term_priority = {"PT": 0, "LLT": 1, "HLT": 2, "HLGT": 3, "SOC": 4}
    for row in csv_rows("vocab_meddra_adverse_effect.csv"):
        meddra_id = row["meddra_id"]
        name = row["meddra_name"].strip()
        if not name:
            continue
        previous = meddra_names.get(meddra_id)
        if previous is None or term_priority.get(row["meddra_term_type"], 9) < term_priority.get(previous[0], 9):
            meddra_names[meddra_id] = (row["meddra_term_type"], name)

    effects_for_name = defaultdict(set)
    seed_pairs = set()
    for ingredient_id, effect_id in seed_edges:
        if effect_id in meddra_names:
            effect_name = meddra_names[effect_id][1]
            effects_for_name[med_name_key(effect_name)].add(effect_id)
            seed_pairs.add((ingredient_id, effect_id))

    condition_classes = {}
    for ingredient_id in seed_ids:
        url = rxclass_url("class/byRxcui.json", {
            "rxcui": ingredient_id,
            "relaSource": "MEDRT",
            "relas": "may_treat",
        })
        info = cached_json(url).get("rxclassDrugInfoList", {}).get("rxclassDrugInfo", []) or []
        for item in info:
            class_item = item.get("rxclassMinConceptItem") or {}
            if class_item.get("classType") != "DISEASE":
                continue
            class_id = class_item.get("classId")
            class_name = class_item.get("className", "")
            if class_id and med_name_key(class_name) in effects_for_name:
                condition_classes[class_id] = class_name

    members_by_class = {}
    member_ids = set()
    for class_id in condition_classes:
        url = rxclass_url("classMembers.json", {
            "classId": class_id,
            "relaSource": "MEDRT",
            "rela": "may_treat",
        })
        members = cached_json(url).get("drugMemberGroup", {}).get("drugMember", []) or []
        member_ids_for_class = set()
        for member in members:
            concept = member.get("minConcept") or {}
            member_id = concept.get("rxcui")
            if member_id in onsides_ingredients:
                member_ids_for_class.add(member_id)
        members_by_class[class_id] = member_ids_for_class
        member_ids.update(member_ids_for_class)

    all_effect_ids = set(seed_ids) | member_ids
    all_edge_counts = collect_edges(all_effect_ids, label_ingredients)
    # Counts were recomputed for all relevant ingredients in one distinct-label pass.

    nodes = {}
    edges = {}

    def add_drug(ingredient_id):
        if ingredient_id in ingredients:
            nodes["drug:" + ingredient_id] = {
                "id": "drug:" + ingredient_id,
                "type": "drug",
                "label": ingredients[ingredient_id],
            }

    for ingredient_id in all_effect_ids:
        add_drug(ingredient_id)

    for (ingredient_id, effect_id), weight in all_edge_counts.items():
        if effect_id not in meddra_names:
            continue
        effect_node_id = "effect:" + effect_id
        nodes[effect_node_id] = {
            "id": effect_node_id,
            "type": "effect",
            "label": meddra_names[effect_id][1],
        }
        source = "drug:" + ingredient_id
        target = effect_node_id
        key = (source, target, "effect")
        edges[key] = {
            "source": source,
            "target": target,
            "kind": "effect",
            "weight": weight,
            "src": "OnSIDES",
        }

    matched_seed_pairs = set()
    effect_ids_by_class = defaultdict(set)
    for class_id, class_name in condition_classes.items():
        effect_ids_by_class[class_id].update(effects_for_name[med_name_key(class_name)])
        if members_by_class.get(class_id):
            for ingredient_id, effect_id in seed_pairs:
                if effect_id in effects_for_name.get(med_name_key(class_name), set()):
                    matched_seed_pairs.add((ingredient_id, effect_id))
        for effect_id in effect_ids_by_class[class_id]:
            effect_node_id = "effect:" + effect_id
            nodes.setdefault(effect_node_id, {
                "id": effect_node_id,
                "type": "effect",
                "label": meddra_names[effect_id][1],
            })
            for member_id in members_by_class.get(class_id, ()):
                add_drug(member_id)
                source = effect_node_id
                target = "drug:" + member_id
                key = (source, target, "condition")
                edges[key] = {
                    "source": source,
                    "target": target,
                    "kind": "condition",
                    "weight": 1,
                    "src": "MED-RT",
                }

    graph = {
        "nodes": sorted(nodes.values(), key=lambda node: (node["type"], node["label"].casefold(), node["id"])),
        "edges": sorted(edges.values(), key=lambda edge: (edge["kind"], edge["source"], edge["target"])),
    }
    OUTPUT.write_text(json.dumps(graph, ensure_ascii=False, separators=(",", ":")) + "\n", encoding="utf-8")
    size = OUTPUT.stat().st_size
    print(f"Seed ingredients found in US OnSIDES: {len(seed_ids)}/{len(SEED_NAMES)}")
    print(f"Seed-drug/effect pairs with at least one MED-RT member: {len(matched_seed_pairs)}")
    print(f"Nodes: {len(graph['nodes'])}; edges: {len(graph['edges'])}")
    print(f"Wrote {OUTPUT.relative_to(ROOT)} ({size:,} bytes)")


if __name__ == "__main__":
    main()
