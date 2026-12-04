# Label Graph prototype

Throwaway UI study for deciding how many graph neighbors are useful before the view becomes difficult to read. It uses the gitignored OnSIDES v3.1.1 CSVs in `data-raw/csv/` and RxClass MED-RT condition membership. This folder is not production code.

## Run

From this folder:

```sh
python3 build_data.py
python3 -m http.server 8080
```

Open <http://localhost:8080/>. The builder uses only Python's standard library. RxClass responses are cached under `data/cache/`; later builds reuse them. The generated `data/graph.json` is local prototype data.

## What to try

- Search for a drug, then click it to compare effect expansion sizes from 5 to 50.
- Click an effect node to show **Drugs listed for this condition** from MED-RT; click an expanded node again to collapse it.
- Compare A (top N by distinct US label count), B (compound parent groups by type), and C (radial ring) without changing the graph data.
- Switch Cose, Concentric, and Breadthfirst layouts, then compare node density and the live node, edge, and layout-time HUD.
- Hover a connection to see whether its source is OnSIDES or MED-RT. Dashed control links lead to “Show N more” and are UI controls, not data relationships.

The condition-to-effect match deliberately uses a trimmed, case-insensitive exact name match between MedDRA and RxClass disease names. The prototype makes no claim about clinical relevance or frequency.
