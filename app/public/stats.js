const status = document.querySelector("#stats-status");
const number = (value) => value.toLocaleString("en-US");

function item(tag, text) {
  const element = document.createElement(tag);
  element.textContent = text;
  return element;
}

function renderTotals(totals) {
  document.querySelector("#stats-totals").replaceChildren(
    item("li", `${number(totals.drugs)} drugs (RxNorm ingredients)`),
    item("li", `${number(totals.drugs_with_listed_effects)} with at least one effect listed on US labels`),
    item("li", `${number(totals.drugs_with_no_listed_effects)} with no effects listed in this data`),
    item("li", `${number(totals.effects)} distinct effects`),
    item("li", `${number(totals.effect_edges)} drug–effect listings, ${number(totals.boxed_warning_edges)} of them flagged as a boxed warning on label`),
    item("li", `${number(totals.condition_edges)} drug–condition listings from MED-RT`),
  );
}

function renderTopDrugs(drugs) {
  document.querySelector("#stats-top").replaceChildren(...drugs.map((drug) => {
    const row = document.createElement("li");
    const link = item("a", drug.label);
    link.href = `/?drug=${encodeURIComponent(drug.id)}`;
    row.append(link, " ", item("span", `${number(drug.effects)} effects listed on labels`));
    return row;
  }));
}

function renderDistribution(distribution, totals) {
  document.querySelector("#stats-distribution-summary").textContent =
    `Among the ${number(totals.drugs_with_listed_effects)} drugs with at least one listed effect, `
    + `the median is ${number(distribution.median)} effects listed on labels, `
    + `and half list between ${number(distribution.p25)} and ${number(distribution.p75)}.`;
  const largest = Math.max(...distribution.buckets.map((bucket) => bucket.count));
  document.querySelector("#stats-histogram").replaceChildren(...distribution.buckets.map((bucket) => {
    const row = document.createElement("li");
    const range = bucket.max === null ? `${number(bucket.min)} or more` : `${number(bucket.min)}–${number(bucket.max)}`;
    const bar = document.createElement("span");
    bar.className = "histogram-bar";
    bar.setAttribute("aria-hidden", "true");
    bar.style.width = `${largest ? (bucket.count / largest) * 100 : 0}%`;
    const track = document.createElement("span");
    track.className = "histogram-track";
    track.append(bar);
    row.append(item("span", `${range} effects listed: ${number(bucket.count)} drugs`), track);
    return row;
  }));
  document.querySelector("#stats-none").textContent =
    `${number(totals.drugs_with_no_listed_effects)} drugs have no effects listed in this data and are not counted above.`;
}

try {
  const response = await fetch("/stats.json");
  if (!response.ok) throw new Error("stats.json request failed");
  const stats = await response.json();
  renderTotals(stats.totals);
  renderTopDrugs(stats.top_drugs);
  renderDistribution(stats.distribution, stats.totals);
  document.querySelector("#stats-build").textContent =
    `Built from OnSIDES v${stats.onsides_release} on ${stats.build_date}.`;
  for (const section of document.querySelectorAll(".stats-copy section")) section.hidden = false;
  status.hidden = true;
} catch {
  status.textContent = "Stats are unavailable right now.";
}
