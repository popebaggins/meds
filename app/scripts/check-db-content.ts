// Pre-deploy safety gate (issue #27): the banned-content check in
// tests/banned-content.test.ts only scans static files (public/*.html,
// public/*.js, src/*), not the database content that data pipelines write.
// This checks every node label and edge src_name in a built database against
// the same BANNED_PATTERN, so a future non-OnSIDES data source (see #26,
// #29) can't ship a label that reads as advice.
import { DatabaseSync } from "node:sqlite";
import { readFileSync } from "node:fs";
import { bannedContentMatches } from "../tests/banned-content-checker";

const DB_FILE = "database";

export type Offender = { id: string; label: string; matches: string[] };

export function checkDatabaseContent(db: InstanceType<typeof DatabaseSync>): Offender[] {
  const offenders: Offender[] = [];
  for (const row of db.prepare("SELECT id, label FROM nodes").all() as Array<{ id: string; label: string }>) {
    const matches = bannedContentMatches(row.label, DB_FILE);
    if (matches.length) offenders.push({ id: row.id, label: row.label, matches });
  }
  for (const row of db.prepare("SELECT DISTINCT src_name FROM edges").all() as Array<{ src_name: string }>) {
    const matches = bannedContentMatches(row.src_name, DB_FILE);
    if (matches.length) offenders.push({ id: "edges.src_name", label: row.src_name, matches });
  }
  return offenders;
}

export function loadSeededDatabase(appDir: string): InstanceType<typeof DatabaseSync> {
  const db = new DatabaseSync(":memory:");
  db.exec(readFileSync(`${appDir}db/schema.sql`, "utf8"));
  db.exec(readFileSync(`${appDir}db/seed.sql`, "utf8"));
  return db;
}
