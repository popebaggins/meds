import { existsSync, readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";

const appDir = fileURLToPath(new URL("../", import.meta.url));
const disclaimerPath = `${appDir}public/disclaimer.html`;
const indexPath = `${appDir}public/index.html`;
const disclaimer = readFileSync(disclaimerPath, "utf8");
const index = readFileSync(indexPath, "utf8");

const RXNORM_STATEMENT =
  "This product uses publicly available data courtesy of the U.S. National Library of Medicine (NLM), "
  + "National Institutes of Health, Department of Health and Human Services; NLM is not responsible for "
  + "the product and does not endorse or recommend this or any other product.";

describe("required credits are present (issue #13)", () => {
  it("credits OnSIDES with its CC BY 4.0 licence and citation", () => {
    expect(disclaimer).toContain("CC BY 4.0");
    expect(disclaimer).toContain("creativecommons.org/licenses/by/4.0");
    expect(disclaimer).toMatch(/OnSIDES.*Tanaka/s);
    expect(disclaimer).toContain("10.1016/j.medj.2025.100642");
  });

  it("includes the exact required NLM RxNorm attribution statement", () => {
    expect(disclaimer).toContain(RXNORM_STATEMENT);
  });

  it("credits openFDA as CC0 public domain", () => {
    expect(disclaimer).toContain("openFDA");
    expect(disclaimer).toContain("CC0");
    expect(disclaimer).toContain("open.fda.gov");
  });

  it("credits MED-RT for condition edges", () => {
    expect(disclaimer).toContain("MED-RT");
  });

  it("credits Cytoscape.js with its MIT licence, citation DOI, and a link back", () => {
    expect(disclaimer).toContain("Cytoscape.js");
    expect(disclaimer).toContain("Copyright (c) 2016-2026, The Cytoscape Consortium.");
    expect(disclaimer).toContain("10.1093/bioinformatics/btv557");
    expect(disclaimer).toContain("js.cytoscape.org");
  });

  it("never claims or implies NLM endorsement, and never embeds an NLM logo image", () => {
    // The NLM terms prohibit using the NLM name/logo "in conjunction with
    // their applications" and require not implying endorsement. Mentioning
    // "NLM" as a source name is fine (and required by the statement
    // itself); claiming endorsement, or embedding an NLM image, is not.
    expect(disclaimer).not.toMatch(/endorsed by (the )?NLM|NLM endorses|NLM-endorsed/i);
    expect(disclaimer).not.toMatch(/<img[^>]*nlm/i);
  });
});

describe("data release version and build date are shown (issue #13)", () => {
  it("index.html has a version badge element wired to data-info.js", () => {
    expect(index).toContain('id="data-version-badge"');
    expect(index).toContain('src="/data-info.js"');
  });

  it("disclaimer.html has a data-currency note wired to data-info.js", () => {
    expect(disclaimer).toContain('id="data-currency-note"');
    expect(disclaimer).toContain('src="/data-info.js"');
  });
});

describe("Cytoscape.js link-back near the graph (issue #25)", () => {
  it("index.html links back to js.cytoscape.org", () => {
    expect(index).toContain("https://js.cytoscape.org");
  });
});

const dataInfoPath = `${appDir}public/data-info.json`;
const dataInfoExists = existsSync(dataInfoPath);

describe.skipIf(!dataInfoExists)("generated data-info.json (requires npm run seed:build)", () => {
  const info = dataInfoExists ? JSON.parse(readFileSync(dataInfoPath, "utf8")) : null;

  it("has an OnSIDES release version and an ISO build date", () => {
    expect(info.onsides_release).toMatch(/^\d+\.\d+(\.\d+)?$/);
    expect(info.build_date).toMatch(/^\d{4}-\d{2}-\d{2}$/);
  });

  it("has positive graph size counts", () => {
    expect(info.drugs).toBeGreaterThan(0);
    expect(info.effects).toBeGreaterThan(0);
    expect(info.effect_edges).toBeGreaterThan(0);
    expect(info.condition_edges).toBeGreaterThan(0);
  });
});

if (!dataInfoExists) {
  describe("generated data-info.json (requires npm run seed:build)", () => {
    it.skip(`skipped: ${dataInfoPath} not found; run "npm run seed:build" first`, () => {});
  });
}
