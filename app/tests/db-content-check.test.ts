import { DatabaseSync } from "node:sqlite";
import { existsSync, readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import { checkDatabaseContent, loadSeededDatabase } from "../scripts/check-db-content";

const appDir = fileURLToPath(new URL("../", import.meta.url));
const schema = readFileSync(`${appDir}db/schema.sql`, "utf8");

function dbWithNodes(rows: Array<[string, string, string]>): InstanceType<typeof DatabaseSync> {
  const db = new DatabaseSync(":memory:");
  db.exec(schema);
  for (const [id, type, label] of rows) {
    db.prepare("INSERT INTO nodes (id, type, label) VALUES (?, ?, ?)").run(id, type, label);
  }
  return db;
}

describe("database content check (issue #27)", () => {
  it("passes on clean labels", () => {
    const db = dbWithNodes([
      ["drug:1", "drug", "ondansetron"],
      ["effect:1", "effect", "Nausea"],
    ]);
    expect(checkDatabaseContent(db)).toEqual([]);
  });

  it("fails when a node label contains banned advice-like phrasing", () => {
    const db = dbWithNodes([
      ["drug:1", "drug", "ondansetron"],
      ["effect:1", "effect", "stop taking if this occurs"],
    ]);
    const offenders = checkDatabaseContent(db);
    expect(offenders).toHaveLength(1);
    expect(offenders[0]).toMatchObject({ id: "effect:1", matches: ["stop taking"] });
  });

  it("fails when an edge's src_name contains a banned phrase", () => {
    const db = dbWithNodes([
      ["drug:1", "drug", "ondansetron"],
      ["effect:1", "effect", "Nausea"],
    ]);
    db.prepare(
      "INSERT INTO edges (src, dst, kind, weight, src_name, boxed_warning) VALUES ('drug:1', 'effect:1', 'effect', 1, 'this drug treats nausea', 0)",
    ).run();
    const offenders = checkDatabaseContent(db);
    expect(offenders).toEqual([{ id: "edges.src_name", label: "this drug treats nausea", matches: ["treats"] }]);
  });
});

const seedPath = `${appDir}db/seed.sql`;
describe.skipIf(!existsSync(seedPath))("the built database (requires npm run seed:build)", () => {
  it("has no banned content in any node label or edge src_name", () => {
    expect(checkDatabaseContent(loadSeededDatabase(appDir))).toEqual([]);
  });
});
