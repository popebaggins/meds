// Shared by index.html and disclaimer.html: shows the OnSIDES release and
// build date from the static data-info.json asset (written by
// scripts/build_seed.py at build time, deployed alongside db/seed.sql).
async function loadDataInfo() {
  try {
    const response = await fetch("/data-info.json");
    if (!response.ok) throw new Error("data-info.json request failed");
    return await response.json();
  } catch {
    return null;
  }
}

const info = await loadDataInfo();

const badge = document.querySelector("#data-version-badge");
if (badge) {
  badge.textContent = info ? ` v${info.onsides_release} · built ${info.build_date}` : "";
}

const currencyNote = document.querySelector("#data-currency-note");
if (currencyNote) {
  currencyNote.textContent = info
    ? `This graph was built from OnSIDES v${info.onsides_release} and RxNorm on ${info.build_date} (${info.drugs} drugs, ${info.effects} effects, ${info.effect_edges} effect edges, ${info.condition_edges} condition edges).`
    : "Build information is unavailable right now.";
}
