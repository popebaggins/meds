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
let selectedDrug;
let expanded = false;
let searchTimer;
let searchRequest = 0;
let currentSuggestions = [];
let loadingNeighbors = false;

function setMessage(message, visible = true) {
  graphMessage.textContent = message;
  graphMessage.hidden = !visible;
  graphMessage.classList.toggle("graph-message--top", Boolean(selectedDrug));
}

function closeSuggestions() {
  suggestions.hidden = true;
  searchInput.setAttribute("aria-expanded", "false");
  searchInput.removeAttribute("aria-activedescendant");
}

function chooseDrug(drug) {
  selectedDrug = drug;
  expanded = false;
  searchInput.value = drug.label;
  closeSuggestions();
  tooltip.hidden = true;
  cy.elements().remove();
  cy.add({ data: { id: drug.id, label: drug.label, type: "drug" } });
  cy.layout({ name: "grid", fit: true, padding: 70, avoidOverlap: true }).run();
  setMessage("", false);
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
    setMessage("Search for a drug to start.", !selectedDrug);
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

async function expandDrug() {
  if (!selectedDrug || loadingNeighbors) return;
  if (expanded) {
    expanded = false;
    cy.elements().remove();
    cy.add({ data: { id: selectedDrug.id, label: selectedDrug.label, type: "drug" } });
    cy.layout({ name: "grid", fit: true, padding: 70 }).run();
    tooltip.hidden = true;
    setMessage("", false);
    return;
  }

  loadingNeighbors = true;
  setMessage("Loading listed effects…", true);
  try {
    const response = await fetch(`/api/node/${encodeURIComponent(selectedDrug.id)}/neighbors?limit=50`);
    if (!response.ok) throw new Error("Effects request failed");
    const data = await response.json();
    expanded = true;
    cy.elements().remove();
    cy.add({ data: { id: selectedDrug.id, label: selectedDrug.label, type: "drug" } });
    const warningEffectIds = new Set(
      data.edges.filter((edge) => edge.boxed_warning).map((edge) => edge.dst),
    );
    for (const node of data.nodes) {
      const boxedWarning = warningEffectIds.has(node.id);
      if (boxedWarning) openedEffects.add(node.id);
      cy.add({
        data: {
          id: node.id,
          label: boxedWarning ? `${node.label}\nboxed warning on label` : node.label,
          type: node.type,
          boxed_warning: boxedWarning ? 1 : 0,
        },
      });
      openedEffects.add(node.id);
    }
    effectCount.textContent = `${openedEffects.size} effects listed on labels across opened drugs`;
    for (const edge of data.edges) {
      cy.add({
        data: {
          id: `${edge.src}-${edge.dst}`,
          source: edge.src,
          target: edge.dst,
          src_name: edge.src_name,
          weight: edge.weight,
          boxed_warning: edge.boxed_warning ? 1 : 0,
        },
      });
    }
    cy.layout({
      name: "circle",
      fit: true,
      padding: 55,
      avoidOverlap: true,
      animate: false,
    }).run();
    setMessage(
      data.nodes.length ? `${data.nodes.length} effects listed on labels.` : "No effects are listed for this drug in this data.",
      data.nodes.length === 0,
    );
  } catch {
    setMessage("Effects could not be loaded.", true);
  } finally {
    loadingNeighbors = false;
  }
}

function showEdgeSource(event) {
  const container = graphElement.getBoundingClientRect();
  const position = event.renderedPosition ?? event.position;
  const source = event.target.data("src_name");
  tooltip.textContent = event.target.data("boxed_warning")
    ? `Source: ${source} · boxed warning on label`
    : `Source: ${source}`;
  tooltip.hidden = false;
  tooltip.style.left = `${Math.max(8, Math.min(position.x + 14, container.width - 150))}px`;
  tooltip.style.top = `${Math.max(8, Math.min(position.y + 12, container.height - 44))}px`;
}

cy = window.cytoscape({
  container: graphElement,
  elements: [],
  minZoom: 0.25,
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
      selector: "edge",
      style: {
        width: "mapData(weight, 1, 100, 1, 3)",
        "line-color": "#b8cbc4",
        "curve-style": "bezier",
        "overlay-opacity": 0,
      },
    },
    {
      selector: "edge:selected",
      style: { "line-color": "#26756d", width: 3 },
    },
  ],
});

cy.on("tap", "node[type = 'drug']", expandDrug);
cy.on("mouseover", "edge", showEdgeSource);
cy.on("tap", "edge", showEdgeSource);
cy.on("mouseout", "edge", () => { tooltip.hidden = true; });
cy.on("tap", (event) => {
  if (event.target === cy) tooltip.hidden = true;
});
