# ADR 0001: Deterministic ring placement for expansion; no cose

Status: accepted (2026-12-05, issue #12)

## Context

The expansion prototype (issue #6) chose both a radial ring (neighbours around the clicked node) and a cose force layout, and flagged that they may conflict: a single Cytoscape layout call applies one algorithm to the whole graph. Expansion is cumulative (clicking a node adds its neighbours to the graph rather than replacing it), up to 50 neighbours per click, with "show more" for longer lists. Pregabalin lists about 330 effects, so a long list has to stay readable, and expanding several levels deep must not sprawl.

## Decision

Placement is fully deterministic, and a node already on screen never moves.

1. **Concentric rows.** A clicked node's neighbours fill rows around it from 260px out, rows and neighbouring nodes 175px apart (the widest rendered node is about 160px), innermost row first, so the most-listed neighbours sit closest. "Show more" keeps filling outward rows.
2. **Full rings for the searched drug, half-rings for everything else.** A node revealed by another node gets half-rings facing away from it, so they don't fold back over the parent's rings.
3. **Claimed space.** Every opened node's rows claim a disc. Before a node's first batch is placed, its half-rings are rotated (up to 90° either side of straight outward) and then pushed further out until no slot overlaps a node or a claimed disc. Any later slot that would still land on something (for example the searched drug's "show more" rows reaching an effect opened in the meantime) is skipped for the next free one. The result behaves like a radial tree: deeper fans sit beyond their parent's rings.
4. **No cose.** After each expansion or collapse the view is fitted to the whole graph. `minZoom` is low (0.02) so a fully expanded long list still fits rather than being clipped.

## Alternatives tried against real data

- **Cytoscape `circle`/`concentric` layout:** repositions the whole graph each time, so earlier expansions jump around; not usable once expansion is cumulative.
- **Ring, then a full cose pass (defaults: `idealEdgeLength` 32, `numIter` 1000, `gravity` 80):** cose discarded the ring and produced a distorted, overlapping blob.
- **Ring, then a tuned "gentle" cose pass on every expansion:** still visibly reshaped a fresh ring and left overlaps.
- **Single rings/half-rings sized so all neighbours fit on one circle, with cose run only when a new batch overlapped existing nodes (existing nodes locked):** shipped in the first version of this ticket and rejected in review. cose pulled some new nodes into the empty middle of rings and flung others far away into an overlapping clump ("the circle breaks"). Fitting 50 neighbours on one half-circle also needed a radius of about 2,800px, so every deeper expansion blew the graph out ("expands wide").

## Verification

Measured in a headless browser against the full OnSIDES v3.1.1 data, counting overlapping node pairs (visible bounding boxes): fixed scenarios (metformin; metformin with two adjacent effects opened; pregabalin after four "show more" batches) and seeded random exploration runs mixing expand, "show more" and collapse across several starting drugs.

## Consequences

- Layout is predictable and cheap: no force simulation runs.
- Deeper fans start beyond their parent's outermost row, so edges from a node in the parent's inner rows cross the parent's outer rows. That is the price of never overlapping.
- A fully expanded long list makes a large graph; at full zoom-out labels are small, and reading them means zooming in.
- Collapsing a node hides its listing, then removes every node no longer reachable from the searched drug through expansions still open. Reachability rather than per-node parent counts is required because the graph has cycles (lisinopril lists Hypertension, and Hypertension's "drugs listed for this condition" include lisinopril); counting parents there removed the tapped node itself and emptied the graph. Remaining nodes keep their positions (no re-layout on collapse, only a re-fit).
