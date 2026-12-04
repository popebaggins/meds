(() => {
  const $ = (selector) => document.querySelector(selector);
  const graphElement = $("#cy");
  const loading = $("#loading");
  const emptyState = $("#empty-state");
  const tooltip = $("#edge-tooltip");
  const countSlider = $("#neighbor-count");
  const countOutput = $("#neighbor-value");
  const layoutSelect = $("#layout-select");
  const layoutNote = $("#layout-note");
  const searchInput = $("#drug-search");
  const searchForm = $("#search-form");
  const byId = new Map();
  const expanded = new Map();
  let graph;
  let cy;
  let rootId;
  let lastFocusId;
  let variant = "top";
  let requestedLayout = "cose";
  let neighborLimit = Number(countSlider.value);
  let renderVersion = 0;

  const layoutDescriptions = {
    cose: "Cose spreads the visible graph.",
    concentric: "Concentric places the active node at the center.",
    breadthfirst: "Breadthfirst layers connected nodes.",
  };

  const escapeHtml = (text) => String(text).replace(/[&<>"']/g, (character) => ({
    "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;",
  })[character]);

  function allowedEdges(nodeId) {
    const node = byId.get(nodeId);
    if (!node) return [];
    const kind = node.type === "drug" ? "effect" : "condition";
    return graph.edges.filter((edge) => {
      if (edge.kind !== kind) return false;
      return edge.source === nodeId || edge.target === nodeId;
    }).map((edge) => {
      const otherId = edge.source === nodeId ? edge.target : edge.source;
      return { edge, other: byId.get(otherId) };
    }).filter((item) => item.other);
  }

  function orderedNeighbors(nodeId) {
    return allowedEdges(nodeId).sort((a, b) => {
      const weightDifference = Number(b.edge.weight || 0) - Number(a.edge.weight || 0);
      return weightDifference || a.other.label.localeCompare(b.other.label);
    });
  }

  function createVisibleGraph() {
    const visibleNodeIds = new Set([rootId]);
    const realEdges = new Map();
    const controlNodes = [];
    const controlEdges = [];
    const parentByNode = new Map();
    const seenExpanded = new Set();
    const queue = [rootId];

    while (queue.length) {
      const nodeId = queue.shift();
      if (!expanded.has(nodeId) || seenExpanded.has(nodeId)) continue;
      seenExpanded.add(nodeId);

      const neighbors = orderedNeighbors(nodeId);
      const count = Math.min(expanded.get(nodeId), neighbors.length);
      const shown = neighbors.slice(0, count);
      const parent = byId.get(nodeId);
      const hasRemaining = neighbors.length > count;

      for (const item of shown) {
        visibleNodeIds.add(item.other.id);
        realEdges.set(`${item.edge.kind}:${item.edge.source}:${item.edge.target}`, item.edge);
        if (variant === "grouped") {
          const groupType = item.other.type;
          const groupId = `compound:${nodeId}:${groupType}`;
          parentByNode.set(item.other.id, groupId);
        }
        if (expanded.has(item.other.id)) queue.push(item.other.id);
      }

      if (hasRemaining) {
        const remaining = neighbors.length - count;
        const moreId = `more:${nodeId}`;
        controlNodes.push({
          data: { id: moreId, label: `Show ${Math.min(neighborLimit, remaining)} more`, controlFor: nodeId },
          classes: "more-control",
        });
        controlEdges.push({
          data: {
            id: `control-edge:${nodeId}`,
            source: nodeId,
            target: moreId,
            kind: "control",
            src: "Prototype UI",
            weight: 0,
          },
          classes: "control-edge",
        });
      }

      if (parent && variant === "grouped") {
        // Parent compounds are assembled below from the visible children.
      }
    }

    const elements = [];
    const compoundIds = new Map();
    if (variant === "grouped") {
      for (const [childId, compoundId] of parentByNode) {
        const child = byId.get(childId);
        const groupType = child.type;
        if (!compoundIds.has(compoundId)) {
          const label = groupType === "effect" ? "Effects" : "Drugs listed for this condition";
          compoundIds.set(compoundId, label);
          elements.push({ data: { id: compoundId, label }, classes: "compound" });
        }
      }
    }

    for (const nodeId of visibleNodeIds) {
      const node = byId.get(nodeId);
      const data = { id: node.id, label: node.label, type: node.type };
      if (parentByNode.has(nodeId) && visibleNodeIds.has(parentByNode.get(nodeId))) {
        data.parent = parentByNode.get(nodeId);
      }
      const classes = [node.type];
      if (expanded.has(nodeId)) classes.push("expanded");
      if (nodeId === lastFocusId) classes.push("focus-node");
      elements.push({ data, classes: classes.join(" ") });
    }

    for (const edge of realEdges.values()) {
      elements.push({
        data: {
          id: `${edge.kind}:${edge.source}:${edge.target}`,
          source: edge.source,
          target: edge.target,
          kind: edge.kind,
          src: edge.src,
          weight: edge.weight,
        },
        classes: edge.kind,
      });
    }
    elements.push(...controlNodes, ...controlEdges);
    return elements;
  }

  function layoutOptions() {
    const name = variant === "ring" ? "concentric" : requestedLayout;
    const focus = cy.getElementById(lastFocusId || rootId);
    const options = {
      name,
      animate: false,
      fit: true,
      padding: 74,
      nodeDimensionsIncludeLabels: true,
      avoidOverlap: true,
      spacingFactor: variant === "ring" ? 1.35 : 1.1,
    };
    if (name === "concentric") {
      options.concentric = (node) => node.id() === (lastFocusId || rootId) ? 10 : 1;
      options.levelWidth = () => 1;
      options.minNodeSpacing = 42;
      options.startAngle = -Math.PI / 2;
    }
    if (name === "breadthfirst") {
      options.directed = false;
      options.roots = focus;
      options.circle = false;
      options.spacingFactor = 1.25;
    }
    return options;
  }

  function updateHud(layoutMs) {
    const realNodes = cy.nodes().filter((node) => !node.hasClass("compound") && !node.hasClass("more-control"));
    const realEdges = cy.edges().filter((edge) => !edge.hasClass("control-edge"));
    $("#visible-nodes").textContent = String(realNodes.length);
    $("#visible-edges").textContent = String(realEdges.length);
    $("#layout-time").textContent = `${Math.round(layoutMs)}ms`;
    const focus = byId.get(lastFocusId || rootId);
    $("#current-title").textContent = focus ? focus.label : "Graph view";

    const activeWithNoNeighbors = [...expanded.keys()].some((id) => orderedNeighbors(id).length === 0);
    emptyState.hidden = realNodes.length > 1 || !activeWithNoNeighbors;
    if (!emptyState.hidden) emptyState.textContent = "No connected nodes in this prototype for this selection.";
  }

  function render() {
    if (!cy || !rootId) return;
    renderVersion += 1;
    const version = renderVersion;
    tooltip.hidden = true;
    emptyState.hidden = true;
    cy.elements().remove();
    cy.add(createVisibleGraph());
    const started = performance.now();
    cy.one("layoutstop", () => {
      if (version !== renderVersion) return;
      cy.fit(cy.elements(), 74);
      updateHud(performance.now() - started);
    });
    cy.layout(layoutOptions()).run();
  }

  function moveTooltip(event) {
    const edge = event.target;
    const stageRect = $(".graph-stage").getBoundingClientRect();
    const position = event.renderedPosition || event.position;
    const source = edge.data("src") || "Unknown source";
    let title = "";
    let detail = "";
    if (source === "OnSIDES") {
      title = "Effects listed on labels";
      detail = `${Number(edge.data("weight") || 0).toLocaleString()} distinct US labels · OnSIDES`;
    } else if (source === "MED-RT") {
      title = "Drugs listed for this condition";
      detail = "MED-RT";
    } else {
      title = "Show more control";
      detail = source;
    }
    tooltip.innerHTML = `<strong>${escapeHtml(title)}</strong>${escapeHtml(detail)}`;
    tooltip.hidden = false;
    const left = Math.max(8, Math.min(position.x + 18, stageRect.width - 270));
    const top = Math.max(8, Math.min(position.y + 16, stageRect.height - 68));
    tooltip.style.left = `${left}px`;
    tooltip.style.top = `${top}px`;
  }

  function setRoot(node) {
    rootId = node.id;
    lastFocusId = node.id;
    expanded.clear();
    searchInput.value = node.label;
    $("#selection-hint").textContent = `Opening ${node.label}`;
    $("#current-title").textContent = node.label;
    render();
  }

  function findDrug(value) {
    const needle = value.trim().toLocaleLowerCase();
    const drugs = graph.nodes.filter((node) => node.type === "drug");
    return drugs.find((node) => node.label.toLocaleLowerCase() === needle)
      || drugs.find((node) => node.label.toLocaleLowerCase().startsWith(needle))
      || drugs.find((node) => node.label.toLocaleLowerCase().includes(needle));
  }

  async function start() {
    try {
      const response = await fetch("data/graph.json");
      if (!response.ok) throw new Error(`Graph request returned ${response.status}`);
      graph = await response.json();
      if (!Array.isArray(graph.nodes) || !Array.isArray(graph.edges)) throw new Error("Graph data has an unexpected shape");
      graph.nodes.forEach((node) => byId.set(node.id, node));
      const options = graph.nodes.filter((node) => node.type === "drug").map((node) => `<option value="${escapeHtml(node.label)}"></option>`).join("");
      $("#drug-options").innerHTML = options;
      $("#dataset-count").textContent = `${graph.nodes.length} nodes · ${graph.edges.length} edges`;
      if (!window.cytoscape) throw new Error("Cytoscape.js did not load. Check the CDN connection.");

      cy = window.cytoscape({
        container: graphElement,
        elements: [],
        minZoom: 0.25,
        maxZoom: 2.4,
        style: [
          { selector: "node", style: {
            "label": "data(label)", "font-family": "Manrope, sans-serif", "font-size": 10,
            "font-weight": 700, "text-wrap": "wrap", "text-max-width": 94,
            "text-valign": "center", "text-halign": "center", "color": "#ffffff",
            "width": 108, "height": 54, "padding": "8px",
            "border-width": 1, "border-color": "#ffffff", "overlay-opacity": 0,
            "transition-property": "border-width, border-color", "transition-duration": "120ms",
          } },
          { selector: "node.drug", style: { "shape": "round-rectangle", "background-color": "#167a76", "border-color": "#d7ebe5", "width": 108, "height": 48, "text-max-width": 92 } },
          { selector: "node.effect", style: { "shape": "ellipse", "background-color": "#d77c4f", "border-color": "#f3dfd1", "width": 108, "height": 60, "text-max-width": 90 } },
          { selector: "node.expanded", style: { "border-width": 3, "border-color": "#173e42" } },
          { selector: "node.focus-node", style: { "border-width": 4, "border-color": "#d9f17a" } },
          { selector: "node.compound", style: {
            "shape": "round-rectangle", "background-color": "#eef4f1", "background-opacity": 0.7,
            "border-color": "#cbdad4", "border-width": 1, "border-style": "dashed",
            "color": "#70817e", "font-size": 9, "font-weight": 600, "text-valign": "top",
            "text-margin-y": 10, "padding": "17px", "text-max-width": 180,
          } },
          { selector: "node.more-control", style: {
            "shape": "round-rectangle", "background-color": "#f5f8e8", "border-color": "#9ebd6e",
            "border-style": "dashed", "color": "#425c37", "font-size": 9, "padding": "10px",
            "text-max-width": 100, "width": 112, "height": 42,
          } },
          { selector: "edge", style: {
            "curve-style": "bezier", "line-color": "#a9c8c1", "width": 1.35,
            "target-arrow-shape": "none", "source-arrow-shape": "none", "opacity": 0.8,
            "overlay-opacity": 0, "transition-property": "line-color, width, opacity", "transition-duration": "100ms",
          } },
          { selector: "edge.effect", style: { "line-color": "#82b6ab" } },
          { selector: "edge.condition", style: { "line-color": "#d9aa8d", "line-style": "dashed" } },
          { selector: "edge.control-edge", style: { "line-color": "#a1b976", "line-style": "dotted", "width": 1 } },
          { selector: "edge:active", style: { "width": 2.6, "opacity": 1 } },
        ],
      });

      cy.on("tap", "node", (event) => {
        const node = event.target;
        const controlFor = node.data("controlFor");
        if (controlFor) {
          const neighbors = orderedNeighbors(controlFor);
          const current = expanded.get(controlFor) || neighborLimit;
          expanded.set(controlFor, Math.min(neighbors.length, current + neighborLimit));
          lastFocusId = controlFor;
          render();
          return;
        }
        const nodeId = node.id();
        const dataNode = byId.get(nodeId);
        if (!dataNode) return;
        lastFocusId = nodeId;
        if (expanded.has(nodeId)) {
          expanded.delete(nodeId);
        } else {
          expanded.set(nodeId, neighborLimit);
        }
        render();
      });
      cy.on("mouseover", "edge", moveTooltip);
      cy.on("mousemove", "edge", moveTooltip);
      cy.on("mouseout", "edge", () => { tooltip.hidden = true; });
      cy.on("tap", "edge", moveTooltip);
      cy.on("tap", (event) => { if (event.target === cy) tooltip.hidden = true; });

      const defaultDrug = findDrug("metformin") || graph.nodes.find((node) => node.type === "drug");
      if (!defaultDrug) throw new Error("No drug nodes are available in graph data.");
      rootId = defaultDrug.id;
      lastFocusId = defaultDrug.id;
      searchInput.value = defaultDrug.label;
      $("#selection-hint").textContent = `Opening ${defaultDrug.label}`;
      loading.hidden = true;
      render();
    } catch (error) {
      loading.hidden = true;
      emptyState.hidden = false;
      emptyState.textContent = `Graph unavailable: ${error.message}. Run python3 build_data.py from prototype/.`;
      console.error(error);
    }
  }

  searchForm.addEventListener("submit", (event) => {
    event.preventDefault();
    if (!graph) return;
    const match = findDrug(searchInput.value);
    if (!match) {
      $("#selection-hint").textContent = "No matching ingredient name in this graph.";
      return;
    }
    setRoot(match);
  });

  document.querySelectorAll("[data-variant]").forEach((button) => {
    button.addEventListener("click", () => {
      variant = button.dataset.variant;
      document.querySelectorAll("[data-variant]").forEach((item) => {
        const active = item === button;
        item.classList.toggle("active", active);
        item.setAttribute("aria-pressed", String(active));
      });
      layoutSelect.disabled = variant === "ring";
      layoutNote.textContent = variant === "ring" ? "Radial ring places neighbours around the active node." : layoutDescriptions[requestedLayout];
      render();
    });
  });

  countSlider.addEventListener("input", () => {
    neighborLimit = Number(countSlider.value);
    countOutput.value = String(neighborLimit);
    countOutput.textContent = String(neighborLimit);
    const min = Number(countSlider.min);
    const max = Number(countSlider.max);
    const percent = ((neighborLimit - min) / (max - min)) * 100;
    countSlider.style.background = `linear-gradient(to right, var(--teal) 0%, var(--teal) ${percent}%, #dbe5e1 ${percent}%, #dbe5e1 100%)`;
    for (const nodeId of expanded.keys()) expanded.set(nodeId, neighborLimit);
    render();
  });

  layoutSelect.addEventListener("change", () => {
    requestedLayout = layoutSelect.value;
    if (variant !== "ring") layoutNote.textContent = layoutDescriptions[requestedLayout];
    render();
  });

  start();
})();
