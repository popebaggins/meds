# ADR 0001: Ring placement for expansion, cose only to resolve collisions

Status: accepted (2026-12-05, issue #12)

## Context

The expansion prototype (issue #6) chose both a radial ring (neighbours around the clicked node) and a cose force layout, and flagged that they may conflict: a single Cytoscape layout call applies one algorithm to the whole graph. Expansion is cumulative (clicking a node adds its neighbours to the graph rather than replacing it), up to 50 neighbours per click, with "show more" for longer lists. Pregabalin lists about 330 effects, so a long list has to stay readable.

## Decision

1. **Placement is deterministic, not a layout algorithm.** The searched drug's neighbours go on a full ring around it. A node revealed by another node fans its neighbours out on a half-circle arc pointing away from that parent, so it does not fold back over the parent's ring. Ring/arc radius is set so adjacent nodes are 175px apart (the widest rendered node is about 160px), and each "show more" batch goes on a wider concentric ring/arc.
2. **cose never shapes a ring.** It runs only when a new batch's nodes actually overlap nodes already on screen (for example two neighbouring effects both expanded, whose arcs point the same way), with every previously placed node locked, so earlier rings never move under the user.
3. After each expansion or collapse the view is fitted to the whole graph. `minZoom` is low (0.02) so a fully expanded long list still fits rather than being clipped.

## Alternatives tried against real data

- **Cytoscape `circle`/`concentric` layout:** repositions the whole graph each time, so earlier expansions jump around; not usable once expansion is cumulative.
- **Ring, then a full cose pass (defaults: `idealEdgeLength` 32, `numIter` 1000, `gravity` 80):** cose discarded the ring and produced a distorted, overlapping blob, because the ideal edge length was far shorter than any ring big enough for 50 nodes.
- **Ring, then a tuned "gentle" cose pass on every expansion:** still visibly reshaped a fresh ring and left overlaps.
- **Full ring at every level, no cose:** a second-level ring overlaps its parent's ring.

Measured with a headless browser against the full OnSIDES v3.1.1 data (overlapping node pairs, visible bounding boxes): metformin, metformin + Diarrhea + the adjacent Nausea (the collision case), and pregabalin after four "show more" batches (252 nodes) all have 0 overlapping pairs with this decision.

## Consequences

- Layout is predictable and cheap: no force simulation runs in the common case.
- A fully expanded long list makes a large graph; at full zoom-out labels are small, and reading them means zooming in. This is a deliberate trade for no overlap.
- Collapsing a node hides its listing, then removes every node no longer reachable from the searched drug through expansions still open. Reachability rather than per-node parent counts is required because the graph has cycles (lisinopril lists Hypertension, and Hypertension's "drugs listed for this condition" include lisinopril); counting parents there removed the tapped node itself and emptied the graph. Remaining nodes keep their positions (no re-layout on collapse, only a re-fit).
