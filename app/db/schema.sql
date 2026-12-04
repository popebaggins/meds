CREATE TABLE IF NOT EXISTS nodes (
  id TEXT PRIMARY KEY,
  type TEXT NOT NULL CHECK (type IN ('drug', 'effect')),
  label TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS edges (
  src TEXT NOT NULL REFERENCES nodes(id),
  dst TEXT NOT NULL REFERENCES nodes(id),
  kind TEXT NOT NULL CHECK (kind IN ('effect', 'condition')),
  weight INTEGER NOT NULL CHECK (weight >= 0),
  src_name TEXT NOT NULL,
  boxed_warning INTEGER NOT NULL DEFAULT 0 CHECK (boxed_warning IN (0, 1))
);

CREATE INDEX IF NOT EXISTS edges_src_idx ON edges(src);
CREATE INDEX IF NOT EXISTS edges_dst_idx ON edges(dst);

CREATE VIRTUAL TABLE IF NOT EXISTS node_search USING fts5(
  id UNINDEXED,
  label,
  type UNINDEXED,
  tokenize = 'unicode61 remove_diacritics 2'
);
