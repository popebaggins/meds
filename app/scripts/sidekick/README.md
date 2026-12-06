# SIDEKICK migration tooling

Scripts for investigating/executing a possible migration of effect nodes from
MedDRA (licensing issue: #24) to HPO/OAE via the SIDEKICK dataset (see #26).

**Status as of 2026-12-05: PoC only.** All numbers so far come from a ~3.75%
byte-range sample of the 160MB dataset (full download was too slow from the
investigating session's network). Re-run `audit.py` against the full file
before treating any coverage or quality numbers as final.

## Pipeline order

1. **Get the data.** Download `Sidekick_v1.ttl` from
   https://doi.org/10.5281/zenodo.17779317 (CC BY 4.0), or split it into
   chunks if bandwidth is constrained (each `sk:SideEffect` association is a
   self-contained Turtle block, so byte-range chunks mostly parse fine even
   when truncated elsewhere in the file).
2. `extract_associations.py 'path/to/*.ttl' associations.json` — regex-parses
   side-effect association blocks into `{drug_name, hpo_id, phenotype_name, ...}` rows.
3. `filter.py associations.json associations_filtered.json` — drops rows
   matching known LLM-extraction-artifact patterns (pregnancy/exposure/
   history/contraindication context that isn't a real adverse reaction).
4. `audit.py associations.json path/to/local-d1.sqlite` — compares against
   this project's current MedDRA effects: coverage, exact-match overlap, and
   a false-positive estimate for whatever `filter.py` would drop. Run before
   *and* after filtering to see the effect of the filter.
5. `import_filtered.py associations_filtered.json path/to/local-d1.sqlite [drug ...]` —
   imports filtered rows as `effect:hpo:<id>` nodes, tagged
   `src_name = 'SIDEKICK (filtered)'` so they're distinguishable from
   existing `effect:<meddra_code>` rows during a transition.

## Known gaps

- Matching is by lowercased drug **name**, not RxCUI, because SIDEKICK's
  association labels only spell out the name (resolving to RxCUI requires
  also parsing the `sk:ingredient_set_*` block, which these scripts don't do
  yet). 3 of this project's 1,866 drug names collide after lowercasing
  (different RxCUIs, same ingredient name, e.g. two `baricitinib` entries) —
  name-based matching can't distinguish them. Low impact at today's scale,
  but worth fixing (parse ingredient sets for an RxCUI-keyed join) before a
  real import.

- `filter.py`'s pattern list came from auditing one sample and is not
  guaranteed exhaustive — re-check a sample of SIDEKICK-only effects after
  filtering the full dataset for new artifact shapes.
- Nothing here checks imported labels against
  `app/tests/banned-content-checker.ts` — that checker only scans static
  files today. See issue #27 before relying on this for anything
  production-bound.
- `extract_associations.py` only pulls `sk:SideEffect` associations
  (drug -> HPO adverse reaction). SIDEKICK's indications/contraindications
  triples (disease/phenotype/drug, see the paper) aren't extracted — add if
  needed for future work on #14.
