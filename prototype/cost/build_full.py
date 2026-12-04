#!/usr/bin/env python3
"""Build a full US OnSIDES/RxClass graph for local D1 cost experiments.

All generated files and HTTP cache entries stay in prototype/cost. RxClass calls
are throttled to at most 9.5 requests/second (below the requested 10/s ceiling).
"""

import csv
import hashlib
import json
import os
import sqlite3
import time
import urllib.error
import urllib.parse
import urllib.request
from collections import defaultdict
from pathlib import Path

HERE = Path(__file__).resolve().parent
CSV_DIR = HERE.parent / "data-raw" / "csv"
CACHE_DIR = HERE / "cache" / "rxclass"
DB_PATH = HERE / "meds.sqlite"
SQL_PATH = HERE / "meds-import.sql"
STATE_PATH = HERE / "build-state.json"
RATE_SECONDS = 1 / 9.5


def csv_rows(filename):
    with (CSV_DIR / filename).open(newline="", encoding="utf-8-sig") as f:
        yield from csv.DictReader(f)


def name_key(name):
    return " ".join((name or "").split()).casefold()


def rxclass_url(rxcui):
    params = urllib.parse.urlencode({
        "rxcui": rxcui,
        "relaSource": "MEDRT",
        "relas": "may_treat",
    })
    return "https://rxnav.nlm.nih.gov/REST/rxclass/class/byRxcui.json?" + params


def cached_json(url, throttle):
    CACHE_DIR.mkdir(parents=True, exist_ok=True)
    key = hashlib.sha256(url.encode()).hexdigest()
    path = CACHE_DIR / (key + ".json")
    if path.exists():
        try:
            return json.loads(path.read_text(encoding="utf-8")), "cache"
        except (UnicodeDecodeError, json.JSONDecodeError):
            pass
    wait = RATE_SECONDS - (time.monotonic() - throttle[0])
    if wait > 0:
        time.sleep(wait)
    request = urllib.request.Request(url, headers={"User-Agent": "meds-cost-local/1.0"})
    try:
        with urllib.request.urlopen(request, timeout=30) as response:
            body = response.read()
        throttle[0] = time.monotonic()
        payload = json.loads(body.decode("utf-8"))
        path.write_bytes(body)
        path.with_suffix(".url.txt").write_text(url + "\n", encoding="utf-8")
        return payload, "fetched"
    except (urllib.error.URLError, urllib.error.HTTPError, TimeoutError, json.JSONDecodeError) as error:
        throttle[0] = time.monotonic()
        print(f"RxClass fetch failed for RxCUI {url}: {error}", flush=True)
        return {}, "failed"


def q(value):
    if value is None:
        return "NULL"
    return "'" + str(value).replace("'", "''") + "'"


def write_dump(db):
    """Emit bounded INSERT statements; each stays well below D1's 100 KB SQL cap."""
    with SQL_PATH.open("w", encoding="utf-8", newline="\n") as out:
        out.write("CREATE TABLE nodes (id TEXT PRIMARY KEY, type TEXT NOT NULL, label TEXT NOT NULL);\n")
        out.write("CREATE TABLE edges (src TEXT NOT NULL, dst TEXT NOT NULL, kind TEXT NOT NULL, weight INTEGER NOT NULL, src_name TEXT NOT NULL, PRIMARY KEY (src, dst, kind));\n")
        out.write("CREATE INDEX edges_src_idx ON edges(src);\nCREATE INDEX edges_dst_idx ON edges(dst);\n")
        out.write("CREATE VIRTUAL TABLE node_search USING fts5(id UNINDEXED, label, type UNINDEXED, tokenize='unicode61');\n")
        for table, select, cols, batch_limit in [
            ("nodes", "SELECT id,type,label FROM nodes ORDER BY id", 3, 150),
            ("edges", "SELECT src,dst,kind,weight,src_name FROM edges ORDER BY src,dst,kind", 5, 100),
            ("node_search", "SELECT id,label,type FROM node_search ORDER BY rowid", 3, 150),
        ]:
            batch = []
            size = 0
            for row in db.execute(select):
                vals = "(" + ",".join(q(v) for v in row) + ")"
                if batch and (len(batch) >= batch_limit or size + len(vals) + 1 > 55_000):
                    out.write(f"INSERT INTO {table} VALUES " + ",".join(batch) + ";\n")
                    batch, size = [], 0
                batch.append(vals)
                size += len(vals) + 1
            if batch:
                out.write(f"INSERT INTO {table} VALUES " + ",".join(batch) + ";\n")


def main():
    if not CSV_DIR.is_dir():
        raise SystemExit(f"CSV directory not found: {CSV_DIR}")
    HERE.mkdir(parents=True, exist_ok=True)
    CACHE_DIR.mkdir(parents=True, exist_ok=True)

    # Resolve US labels to all their RxNorm ingredients, following build_data.py.
    ingredient_names = {}
    for row in csv_rows("vocab_rxnorm_ingredient.csv"):
        if row.get("rxnorm_term_type") == "Ingredient":
            ingredient_names[row["rxnorm_id"]] = row["rxnorm_name"].strip()
    product_ingredients = defaultdict(set)
    for row in csv_rows("vocab_rxnorm_ingredient_to_product.csv"):
        if row["ingredient_id"] in ingredient_names:
            product_ingredients[row["product_id"]].add(row["ingredient_id"])
    label_products = defaultdict(set)
    for row in csv_rows("product_to_rxnorm.csv"):
        label_products[row["label_id"]].add(row["rxnorm_product_id"])
    us_labels = set()
    for row in csv_rows("product_label.csv"):
        if row["source"] == "US":
            us_labels.add(row["label_id"])
    label_ingredients = {}
    all_ingredients = set()
    for label_id in us_labels:
        found = set()
        for product_id in label_products.get(label_id, ()):
            found.update(product_ingredients.get(product_id, ()))
        if found:
            label_ingredients[label_id] = found
            all_ingredients.update(found)
    print(f"US labels mapped to ingredients: {len(label_ingredients):,}; distinct ingredients: {len(all_ingredients):,}", flush=True)

    # Load all US ingredient/effect/label tuples into disk-backed SQLite so the
    # final weight is the number of distinct US labels, as in build_data.py.
    work_path = HERE / "mentions-work.sqlite"
    work = sqlite3.connect(work_path)
    work.execute("PRAGMA journal_mode=OFF")
    work.execute("PRAGMA synchronous=OFF")
    work.execute("CREATE TABLE IF NOT EXISTS mentions (ingredient TEXT, effect TEXT, label TEXT, PRIMARY KEY (ingredient,effect,label)) WITHOUT ROWID")
    work.execute("DELETE FROM mentions")
    batch = []
    for row in csv_rows("product_adverse_effect.csv"):
        label_id = row["product_label_id"]
        if label_id not in label_ingredients:
            continue
        effect_id = row["effect_meddra_id"]
        if not effect_id:
            continue
        for ingredient_id in label_ingredients[label_id]:
            batch.append((ingredient_id, effect_id, label_id))
        if len(batch) >= 25_000:
            work.executemany("INSERT OR IGNORE INTO mentions VALUES (?,?,?)", batch)
            batch.clear()
    if batch:
        work.executemany("INSERT OR IGNORE INTO mentions VALUES (?,?,?)", batch)
    work.commit()

    effect_names = {}
    term_priority = {"PT": 0, "LLT": 1, "HLT": 2, "HLGT": 3, "SOC": 4}
    for row in csv_rows("vocab_meddra_adverse_effect.csv"):
        meddra_id, name = row["meddra_id"], row["meddra_name"].strip()
        if name and (meddra_id not in effect_names or term_priority.get(row["meddra_term_type"], 9) < effect_names[meddra_id][0]):
            effect_names[meddra_id] = (term_priority.get(row["meddra_term_type"], 9), name)

    if DB_PATH.exists():
        DB_PATH.unlink()
    db = sqlite3.connect(DB_PATH)
    db.execute("PRAGMA journal_mode=OFF")
    db.execute("PRAGMA synchronous=OFF")
    db.executescript("""
        CREATE TABLE nodes (id TEXT PRIMARY KEY, type TEXT NOT NULL, label TEXT NOT NULL);
        CREATE TABLE edges (src TEXT NOT NULL, dst TEXT NOT NULL, kind TEXT NOT NULL, weight INTEGER NOT NULL, src_name TEXT NOT NULL, PRIMARY KEY (src,dst,kind));
        CREATE INDEX edges_src_idx ON edges(src);
        CREATE INDEX edges_dst_idx ON edges(dst);
        CREATE VIRTUAL TABLE node_search USING fts5(id UNINDEXED, label, type UNINDEXED, tokenize='unicode61');
    """)
    relevant_effect_ids = {row[0] for row in work.execute("SELECT DISTINCT effect FROM mentions")}
    db.executemany("INSERT INTO nodes VALUES (?,?,?)", (("drug:" + i, "drug", ingredient_names[i]) for i in sorted(all_ingredients)))
    db.executemany("INSERT INTO nodes VALUES (?,?,?)", (("effect:" + i, "effect", effect_names[i][1]) for i in sorted(relevant_effect_ids) if i in effect_names))
    # Edge weights are distinct US label counts.
    edge_rows = (("drug:" + i, "effect:" + e, "effect", count, "OnSIDES")
                 for i, e, count in work.execute("SELECT ingredient,effect,COUNT(*) FROM mentions GROUP BY ingredient,effect")
                 if e in effect_names)
    db.executemany("INSERT INTO edges VALUES (?,?,?,?,?)", edge_rows)
    db.execute("INSERT INTO node_search (id,label,type) SELECT id,label,type FROM nodes")
    db.commit()

    # Discover MED-RT may_treat disease classes for every ingredient; map each
    # disease class name to MedDRA effects with the same normalized name. These
    # are the same class-name matching semantics as prototype/build_data.py.
    effect_ids_by_name = defaultdict(set)
    for effect_id, (_, label) in effect_names.items():
        effect_ids_by_name[name_key(label)].add(effect_id)
    cache_hit = fetched = failed = 0
    throttle = [0.0]
    max_calls = int(os.environ.get("MAX_RXCLASS_CALLS", "0"))
    condition_edges = set()
    sorted_ingredients = sorted(all_ingredients)
    for index, ingredient_id in enumerate(sorted_ingredients, 1):
        url = rxclass_url(ingredient_id)
        payload, status = cached_json(url, throttle)
        if status == "cache":
            cache_hit += 1
        elif status == "fetched":
            fetched += 1
        else:
            failed += 1
        infos = payload.get("rxclassDrugInfoList", {}).get("rxclassDrugInfo", []) or []
        for item in infos:
            concept = item.get("rxclassMinConceptItem") or {}
            if concept.get("classType") != "DISEASE":
                continue
            class_name = name_key(concept.get("className", ""))
            for effect_id in effect_ids_by_name.get(class_name, ()):
                condition_edges.add(("effect:" + effect_id, "drug:" + ingredient_id))
        if index % 250 == 0 or index == len(sorted_ingredients):
            print(f"RxClass {index:,}/{len(sorted_ingredients):,}: fetched={fetched:,}, cached={cache_hit:,}, failed={failed:,}, matched condition edges={len(condition_edges):,}", flush=True)
        if max_calls and index >= max_calls:
            print(f"Stopped at MAX_RXCLASS_CALLS={max_calls}; condition graph is partial.", flush=True)
            break
    # Node and FTS rows already cover every US OnSIDES ingredient/effect.
    db.executemany("INSERT OR IGNORE INTO edges VALUES (?,?,?,?,?)", ((src, dst, "condition", 1, "MED-RT") for src, dst in sorted(condition_edges)))
    db.commit()

    node_count = db.execute("SELECT COUNT(*) FROM nodes").fetchone()[0]
    effect_count = db.execute("SELECT COUNT(*) FROM edges WHERE kind='effect'").fetchone()[0]
    condition_count = db.execute("SELECT COUNT(*) FROM edges WHERE kind='condition'").fetchone()[0]
    node_kind = dict(db.execute("SELECT type,COUNT(*) FROM nodes GROUP BY type"))
    complete = (len(condition_edges) >= 0 and (not max_calls or max_calls >= len(sorted_ingredients))) and failed == 0
    state = {
        "ingredients_total": len(sorted_ingredients), "rxclass_fetched": fetched,
        "rxclass_cache_hits": cache_hit, "rxclass_failures": failed,
        "rxclass_processed": min(len(sorted_ingredients), max_calls) if max_calls else len(sorted_ingredients),
        "condition_edges_matched": condition_count, "condition_fetch_complete": complete,
    }
    STATE_PATH.write_text(json.dumps(state, indent=2) + "\n", encoding="utf-8")
    write_dump(db)
    print("\nBUILD SUMMARY", flush=True)
    print(f"Nodes by type: {json.dumps(node_kind, sort_keys=True)}", flush=True)
    print(f"Edges by kind: effect={effect_count:,}, condition={condition_count:,}", flush=True)
    print(f"SQLite file: {DB_PATH.stat().st_size:,} bytes", flush=True)
    print(f"SQL dump: {SQL_PATH.stat().st_size:,} bytes", flush=True)
    print(f"D1 logical row writes (node rows + node PK index + edge rows + edge PK index + 2 edge-index entries + one FTS row per node): {node_count * 3 + (effect_count + condition_count) * 4:,}", flush=True)
    print(f"Condition fetch complete: {complete}; state: {STATE_PATH}", flush=True)
    db.close()
    work.close()


if __name__ == "__main__":
    main()
