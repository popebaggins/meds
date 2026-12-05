const searchForm = document.querySelector("#search-form");
const searchInput = document.querySelector("#drug-search");
const suggestions = document.querySelector("#suggestions");
const graphMessage = document.querySelector("#graph-message");
const tooltip = document.querySelector("#edge-tooltip");
const graphElement = document.querySelector("#graph");
const firstVisitBanner = document.querySelector("#first-visit-banner");
const dismissBanner = document.querySelector("#dismiss-banner");
const effectCount = document.querySelector("#effect-count");
const openedEffects = new Set();

// Only MED-RT has a link-out so far; OnSIDES per-edge sourcing is tracked separately (issue #13).
const SOURCE_LINKS = {
  "MED-RT": "https://www.nlm.nih.gov/research/umls/sourcereleasedocs/current/MED-RT/index.html",
};

const MORE_SUFFIX = "::more";
const MIN_RING_RADIUS = 90;
// Spacing between adjacent ring node centers, in pixels. Must clear the
// widest rendered node — a 140px drug pill plus 2 × 8px style padding plus
// its border, about 160px — with a visible gap, or the ring's own math
// packs nodes into each other.
const RING_NODE_SPACING = 175;
const VISIBLE_BOX = { includeOverlays: false };

const bannerStorageKey = "meds-graph-safety-banner-seen";
try {
  const seen = localStorage.getItem(bannerStorageKey) === "true";
  firstVisitBanner.hidden = seen;
  if (!seen) localStorage.setItem(bannerStorageKey, "true");
} catch {
  firstVisitBanner.hidden = false;
}
dismissBanner.addEventListener("click", () => {
  firstVisitBanner.hidden = true;
});

let cy;
let hasGraph = false;
let rootId = null;
let searchTimer;
let searchRequest = 0;
let currentSuggestions = [];
let loadingNeighbors = false;

// Cascade bookkeeping. A node can be revealed by more than one expanded
// node (the same effect listed for two drugs); what stays on screen after a
// collapse is decided by reachability from the searched drug (see
// collapseNode).
const childrenOf = new Map(); // nodeId -> Set<childId> (includes the "show more" chip's id)
const parentsOf = new Map(); // nodeId -> Set<parentId>, used to aim a node's arc away from what revealed it
const expandedState = new Map(); // nodeId -> { offset, hasMore, placement }

function setMessage(message, visible = true) {
  graphMessage.textContent = message;
  graphMessage.hidden = !visible;
  graphMessage.classList.toggle("graph-message--top", hasGraph);
}

function closeSuggestions() {
  suggestions.hidden = true;
  searchInput.setAttribute("aria-expanded", "false");
  searchInput.removeAttribute("aria-activedescendant");
}

function resetToNode(node) {
  hasGraph = true;
  rootId = node.id;
  tooltip.hidden = true;
  cy.elements().remove();
  childrenOf.clear();
  parentsOf.clear();
  expandedState.clear();
  cy.add({ data: { id: node.id, label: node.label, type: node.type }, position: { x: 0, y: 0 } });
  cy.layout({ name: "grid", fit: true, padding: 70, avoidOverlap: true }).run();
  setMessage("", false);
}

function chooseDrug(drug) {
  searchInput.value = drug.label;
  closeSuggestions();
  resetToNode({ id: drug.id, label: drug.label, type: "drug" });
}

function showSuggestions(results) {
  currentSuggestions = results.slice(0, 10);
  suggestions.replaceChildren();
  for (const [index, drug] of currentSuggestions.entries()) {
    const option = document.createElement("button");
    option.id = `suggestion-${index}`;
    option.className = "suggestion";
    option.type = "button";
    option.setAttribute("role", "option");
    option.setAttribute("aria-selected", "false");
    option.textContent = drug.label;
    option.addEventListener("click", () => chooseDrug(drug));
    suggestions.append(option);
  }
  const visible = results.length > 0;
  suggestions.hidden = !visible;
  searchInput.setAttribute("aria-expanded", String(visible));
  if (!visible && searchInput.value.trim()) setMessage("No matching drug.", true);
}

async function searchDrugs(query) {
  const requestNumber = ++searchRequest;
  const response = await fetch(`/api/search?q=${encodeURIComponent(query)}`);
  if (!response.ok) throw new Error("Search request failed");
  const data = await response.json();
  if (requestNumber !== searchRequest) return [];
  return data.results;
}

searchInput.addEventListener("input", () => {
  clearTimeout(searchTimer);
  const query = searchInput.value.trim();
  if (!query) {
    ++searchRequest;
    closeSuggestions();
    setMessage("Search for a drug to start.", !hasGraph);
    return;
  }
  searchTimer = setTimeout(async () => {
    try {
      showSuggestions(await searchDrugs(query));
    } catch {
      showSuggestions([]);
      setMessage("Search results are unavailable.", true);
    }
  }, 140);
});

searchInput.addEventListener("keydown", (event) => {
  const options = [...suggestions.querySelectorAll("[role=option]")];
  const activeIndex = options.findIndex((option) => option.getAttribute("aria-selected") === "true");
  if (event.key === "Enter" && activeIndex >= 0 && currentSuggestions[activeIndex]) {
    event.preventDefault();
    chooseDrug(currentSuggestions[activeIndex]);
    return;
  }
  if (event.key === "Escape") {
    closeSuggestions();
    return;
  }
  if (event.key !== "ArrowDown" && event.key !== "ArrowUp") return;
  if (options.length === 0) return;
  event.preventDefault();
  const nextIndex = event.key === "ArrowDown"
    ? (activeIndex + 1) % options.length
    : (activeIndex <= 0 ? options.length - 1 : activeIndex - 1);
  options.forEach((option, index) => option.setAttribute("aria-selected", String(index === nextIndex)));
  searchInput.setAttribute("aria-activedescendant", `suggestion-${nextIndex}`);
  options[nextIndex].scrollIntoView({ block: "nearest" });
});

suggestions.addEventListener("keydown", (event) => {
  if (event.key === "Escape") {
    closeSuggestions();
    searchInput.focus();
  }
});

document.addEventListener("click", (event) => {
  if (!searchForm.contains(event.target)) closeSuggestions();
});

searchForm.addEventListener("submit", async (event) => {
  event.preventDefault();
  const query = searchInput.value.trim();
  if (!query) return;
  try {
    const results = await searchDrugs(query);
    const exact = results.find((drug) => drug.label.toLocaleLowerCase() === query.toLocaleLowerCase());
    const drug = exact ?? results[0];
    if (drug) chooseDrug(drug);
    else {
      showSuggestions([]);
      setMessage("No matching drug.", false);
    }
  } catch {
    setMessage("Search results are unavailable.", false);
  }
});

function moreChipId(parentId) {
  return `${parentId}${MORE_SUFFIX}`;
}

function ensureSet(map, key) {
  if (!map.has(key)) map.set(key, new Set());
  return map.get(key);
}

function linkChild(parentId, childId) {
  ensureSet(childrenOf, parentId).add(childId);
  ensureSet(parentsOf, childId).add(parentId);
}

function unlinkChild(parentId, childId) {
  childrenOf.get(parentId)?.delete(childId);
  parentsOf.get(childId)?.delete(parentId);
}

function removeMoreChip(parentId) {
  const moreId = moreChipId(parentId);
  const chip = cy.getElementById(moreId);
  if (chip.length) {
    unlinkChild(parentId, moreId);
    cy.remove(chip);
  }
}

// Layout decision (issue #12, settling the ring-vs-cose conflict flagged
// in issue #6), made by trying each against real data:
//
// 1. Neighbours of the clicked node are placed deterministically around
//    it: a full ring for a node nothing else revealed (the searched drug),
//    or an outward-facing arc for a node revealed by another, so its
//    neighbours fan away from that parent instead of folding back over the
//    parent's own ring. Each "show more" batch goes on a wider concentric
//    ring/arc, so a long list (pregabalin, ~300 effects) reads as tidy
//    rings rather than a pile.
// 2. cose is NOT used to shape those rings: run over a fresh ring, even
//    tuned gently, it discarded the ring and produced a distorted,
//    overlapping blob.
// 3. cose IS used for what it is good at, resolving collisions — but only
//    when a new batch actually overlaps something already on screen (e.g.
//    two neighbouring effects both expanded, whose arcs point the same
//    way), and only moving the new nodes: everything already placed is
//    locked so earlier rings never shift under the user.
function polar(center, radius, angle) {
  return { x: center.x + radius * Math.cos(angle), y: center.y + radius * Math.sin(angle) };
}

function firstParentOf(nodeId) {
  const parents = parentsOf.get(nodeId);
  return parents && parents.size ? parents.values().next().value : null;
}

// Decided once, on a node's first expansion, and reused for its later
// "show more" batches so they stay concentric with the first.
function placementFor(nodeId) {
  const existing = expandedState.get(nodeId)?.placement;
  if (existing) return existing;
  const parentId = firstParentOf(nodeId);
  if (!parentId || !cy.getElementById(parentId).length) return { span: 2 * Math.PI, start: 0 };
  const center = cy.getElementById(nodeId).position();
  const from = cy.getElementById(parentId).position();
  const outward = Math.atan2(center.y - from.y, center.x - from.x);
  return { span: Math.PI, start: outward - Math.PI / 2 };
}

function ringPositions(nodeId, placement, newCount, priorCount) {
  if (newCount === 0) return [];
  const total = priorCount + newCount;
  // Arc length must fit `total` nodes spaced RING_NODE_SPACING apart.
  const radius = Math.max(MIN_RING_RADIUS, Math.round((total * RING_NODE_SPACING) / placement.span));
  const fullCircle = placement.span >= 2 * Math.PI;
  const slots = fullCircle ? total : Math.max(1, total - 1);
  const angleStep = placement.span / slots;
  const center = cy.getElementById(nodeId).position();
  return Array.from({ length: newCount }, (_, index) =>
    polar(center, radius, placement.start + (priorCount + index) * angleStep));
}

function overlaps(a, b) {
  return a.x1 < b.x2 && a.x2 > b.x1 && a.y1 < b.y2 && a.y2 > b.y1;
}

function newNodesOverlapExisting(newIds, existingIds) {
  const existingBoxes = existingIds
    .map((id) => cy.getElementById(id))
    .filter((node) => node.length)
    .map((node) => node.boundingBox(VISIBLE_BOX));
  return newIds.some((id) => {
    const box = cy.getElementById(id).boundingBox(VISIBLE_BOX);
    return existingBoxes.some((other) => overlaps(box, other));
  });
}

function resolveCollisions(existingIds, newIds, idealEdgeLength) {
  if (!newIds.length || !newNodesOverlapExisting(newIds, existingIds)) return;
  const locked = [];
  for (const id of existingIds) {
    const node = cy.getElementById(id);
    if (node.length && !node.locked()) {
      node.lock();
      locked.push(node);
    }
  }
  cy.layout({
    name: "cose",
    fit: false,
    animate: false,
    randomize: false,
    numIter: 200,
    gravity: 0,
    idealEdgeLength,
    nodeRepulsion: 20000,
    nodeOverlap: 20,
  }).run();
  for (const node of locked) node.unlock();
}

function fitView() {
  cy.fit(undefined, 55);
}

async function fetchNeighbors(nodeId, offset) {
  const response = await fetch(`/api/node/${encodeURIComponent(nodeId)}/neighbors?limit=50&offset=${offset}`);
  if (!response.ok) throw new Error("Neighbors request failed");
  return response.json();
}

async function loadNeighbors(parent, offset) {
  if (loadingNeighbors) return;
  loadingNeighbors = true;
  const isEffect = parent.type === "effect";
  setMessage(isEffect ? "Loading drugs listed for this condition…" : "Loading listed effects…", true);
  try {
    const data = await fetchNeighbors(parent.id, offset);
    // Collapsed away, or replaced by a new search, while the request was in flight.
    if (!cy.getElementById(parent.id).length) {
      setMessage("", false);
      return;
    }
    removeMoreChip(parent.id);

    const priorCount = childrenOf.get(parent.id)?.size ?? 0;
    const newNodes = data.nodes.filter((neighbor) => !cy.getElementById(neighbor.id).length);
    const placement = placementFor(parent.id);
    // One extra slot after the batch for the "show more" chip, so it never
    // sits on top of the last neighbour.
    const slotCount = newNodes.length + (data.has_more ? 1 : 0);
    const positions = ringPositions(parent.id, placement, slotCount, priorCount);
    const existingIds = cy.nodes().map((node) => node.id());

    const warningEffectIds = new Set(
      data.edges.filter((edge) => edge.boxed_warning).map((edge) => edge.dst),
    );
    newNodes.forEach((neighbor, index) => {
      const boxedWarning = warningEffectIds.has(neighbor.id);
      cy.add({
        data: {
          id: neighbor.id,
          label: boxedWarning ? `${neighbor.label}\nboxed warning on label` : neighbor.label,
          type: neighbor.type,
          boxed_warning: boxedWarning ? 1 : 0,
        },
        position: positions[index],
      });
    });
    for (const node of data.nodes) {
      linkChild(parent.id, node.id);
      // Opening a drug reveals effects listed on its labels; opening an
      // effect reveals drugs, which the count does not track.
      if (!isEffect) openedEffects.add(node.id);
    }
    if (!isEffect && data.nodes.length) {
      effectCount.textContent = `${openedEffects.size} effects listed on labels across opened drugs`;
    }
    for (const edge of data.edges) {
      const edgeId = `${edge.src}-${edge.dst}`;
      if (cy.getElementById(edgeId).length) continue;
      cy.add({
        data: {
          id: edgeId,
          source: edge.src,
          target: edge.dst,
          kind: edge.kind,
          src_name: edge.src_name,
          weight: edge.weight,
          boxed_warning: edge.boxed_warning ? 1 : 0,
        },
      });
    }

    const loadedCount = offset + data.nodes.length;
    expandedState.set(parent.id, { offset: loadedCount, hasMore: data.has_more, placement });
    const newIds = newNodes.map((neighbor) => neighbor.id);
    if (data.has_more) {
      const moreId = moreChipId(parent.id);
      cy.add({ data: { id: moreId, label: "Show more", type: "more" }, position: positions[newNodes.length] });
      cy.add({ data: { id: `${parent.id}-${moreId}`, source: parent.id, target: moreId, kind: "more" } });
      linkChild(parent.id, moreId);
      newIds.push(moreId);
    }

    const center = cy.getElementById(parent.id).position();
    const radius = positions.length ? Math.hypot(positions[0].x - center.x, positions[0].y - center.y) : MIN_RING_RADIUS;
    resolveCollisions(existingIds, newIds, radius);
    fitView();

    const totalShown = priorCount + newNodes.length;
    setMessage(
      totalShown
        ? ""
        : (isEffect ? "No drugs are listed for this condition in this data." : "No effects are listed for this drug in this data."),
      totalShown === 0,
    );
  } catch {
    setMessage(isEffect ? "Drugs listed for this condition could not be loaded." : "Effects could not be loaded.", true);
  } finally {
    loadingNeighbors = false;
  }
}

// Collapsing hides a node's listing, then removes every node no longer
// reachable from the searched drug through the expansions still open.
// Reachability (not per-node parent counts) is required because the graph
// has cycles: a drug can list an effect and also appear in that effect's
// "drugs listed for this condition" (lisinopril and Hypertension), and
// counting parents there either removes the tapped node itself or lets two
// nodes keep each other on screen after everything above them is closed.
function collapseNode(nodeId) {
  for (const childId of childrenOf.get(nodeId) ?? []) parentsOf.get(childId)?.delete(nodeId);
  childrenOf.set(nodeId, new Set());
  expandedState.delete(nodeId);
  cy.remove(cy.getElementById(nodeId).outgoers("edge"));
  removeUnreachable();
}

function removeUnreachable() {
  const reachable = new Set([rootId]);
  const queue = [rootId];
  while (queue.length) {
    for (const childId of childrenOf.get(queue.pop()) ?? []) {
      if (!reachable.has(childId)) {
        reachable.add(childId);
        queue.push(childId);
      }
    }
  }
  const orphans = cy.nodes().filter((node) => !reachable.has(node.id()));
  orphans.forEach((node) => {
    const id = node.id();
    for (const childId of childrenOf.get(id) ?? []) parentsOf.get(childId)?.delete(id);
    childrenOf.delete(id);
    parentsOf.delete(id);
    expandedState.delete(id);
  });
  cy.remove(orphans);
}

function handleNodeTap(event) {
  const node = event.target.data();
  if (node.type === "more") {
    const parentId = node.id.slice(0, -MORE_SUFFIX.length);
    const parentData = cy.getElementById(parentId).data();
    const state = expandedState.get(parentId);
    loadNeighbors({ id: parentId, label: parentData.label, type: parentData.type }, state?.offset ?? 0);
    return;
  }
  if (expandedState.has(node.id)) {
    collapseNode(node.id);
    fitView();
    return;
  }
  loadNeighbors({ id: node.id, label: node.label, type: node.type }, 0);
}

function showEdgeSource(event) {
  const sourceName = event.target.data("src_name");
  if (!sourceName) return; // the "show more" chip's connector edge has no source
  const container = graphElement.getBoundingClientRect();
  const position = event.renderedPosition ?? event.position;
  const sourceUrl = SOURCE_LINKS[sourceName];
  tooltip.replaceChildren(document.createTextNode("Source: "));
  if (sourceUrl) {
    const link = document.createElement("a");
    link.href = sourceUrl;
    link.target = "_blank";
    link.rel = "noopener noreferrer";
    link.textContent = sourceName;
    tooltip.append(link);
  } else {
    tooltip.append(document.createTextNode(sourceName));
  }
  if (event.target.data("boxed_warning")) tooltip.append(document.createTextNode(" · boxed warning on label"));
  tooltip.hidden = false;
  tooltip.style.left = `${Math.max(8, Math.min(position.x + 14, container.width - 150))}px`;
  tooltip.style.top = `${Math.max(8, Math.min(position.y + 12, container.height - 44))}px`;
}

cy = window.cytoscape({
  container: graphElement,
  elements: [],
  // A long effect list (e.g. pregabalin's ~300+, loaded via repeated "show
  // more") grows the ring's radius a long way; minZoom must stay low enough
  // that fit() can always show the whole thing rather than clipping it.
  minZoom: 0.02,
  maxZoom: 2,
  style: [
    {
      selector: "node",
      style: {
        label: "data(label)",
        "font-family": "ui-sans-serif, system-ui, sans-serif",
        "font-size": 12,
        "font-weight": 600,
        color: "#fff",
        "text-wrap": "wrap",
        "text-max-width": 116,
        "text-valign": "center",
        "text-halign": "center",
        width: 140,
        height: 50,
        padding: 8,
        "overlay-opacity": 0,
        "border-width": 2,
        "border-color": "#fff",
      },
    },
    {
      selector: "node[type = 'drug']",
      style: {
        shape: "round-rectangle",
        "background-color": "#26756d",
        "border-color": "#d6e9e3",
        height: 52,
      },
    },
    {
      selector: "node[type = 'effect']",
      style: {
        shape: "ellipse",
        "background-color": "#c66c45",
        "border-color": "#f1ddd3",
        width: 134,
        height: 60,
        "text-max-width": 116,
      },
    },
    {
      selector: "node[type = 'effect'][boxed_warning = 1]",
      style: {
        "border-width": 4,
        "border-color": "#662d1b",
        "border-style": "dashed",
      },
    },
    {
      selector: "node[type = 'more']",
      style: {
        shape: "round-rectangle",
        "background-color": "#fff",
        "border-color": "#9fb0a8",
        "border-width": 1.5,
        "border-style": "dashed",
        color: "#3f4a45",
        "font-size": 11,
        width: 96,
        height: 34,
        padding: 4,
      },
    },
    {
      selector: "edge",
      style: {
        width: "mapData(weight, 1, 100, 1, 3)",
        "line-color": "#b8cbc4",
        "curve-style": "bezier",
        "overlay-opacity": 0,
      },
    },
    {
      selector: "edge[kind = 'condition']",
      style: { "line-style": "dashed" },
    },
    {
      selector: "edge[kind = 'more']",
      style: { "line-color": "#c7d1cb", "line-style": "dotted", width: 1 },
    },
    {
      selector: "edge:selected",
      style: { "line-color": "#26756d", width: 3 },
    },
  ],
});

cy.on("tap", "node", handleNodeTap);
cy.on("mouseover", "edge", showEdgeSource);
cy.on("tap", "edge", showEdgeSource);
cy.on("mouseout", "edge", () => { tooltip.hidden = true; });
cy.on("tap", (event) => {
  if (event.target === cy) tooltip.hidden = true;
});
