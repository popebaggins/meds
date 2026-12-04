#!/usr/bin/env python3
"""Run the staged remote D1 import one day at a time, with a resume point.

db/import/manifest.json (written by build_seed.py) lists day files and
their estimated writes. This script executes the next day that hasn't been
recorded as done yet in db/import/.progress.json, so re-running it after an
interruption, or on the next UTC day, continues where it left off instead of
re-running completed days against the 100k writes/day free-plan limit.

Usage (from app/):
  python3 scripts/import_staged.py             # run the next pending day
  python3 scripts/import_staged.py --status     # show progress, run nothing
  python3 scripts/import_staged.py --database meds-graph
"""

import argparse
import json
import subprocess
import sys
from pathlib import Path

APP_DIR = Path(__file__).resolve().parents[1]
IMPORT_DIR = APP_DIR / "db" / "import"
MANIFEST_PATH = IMPORT_DIR / "manifest.json"
PROGRESS_PATH = IMPORT_DIR / ".progress.json"


def load_manifest() -> dict:
    if not MANIFEST_PATH.exists():
        sys.exit(f"No manifest at {MANIFEST_PATH}. Run scripts/build_seed.py first.")
    return json.loads(MANIFEST_PATH.read_text(encoding="utf-8"))


def load_progress() -> dict:
    if PROGRESS_PATH.exists():
        return json.loads(PROGRESS_PATH.read_text(encoding="utf-8"))
    return {"completed_days": [], "cleared": False}


def run_wrangler(database: str, local: bool, *, command: str | None = None, file: Path | None = None) -> int:
    args = ["npx", "wrangler", "d1", "execute", database, "--local" if local else "--remote"]
    if command is not None:
        args.append(f"--command={command}")
    if file is not None:
        args.append(f"--file={file.relative_to(APP_DIR)}")
    return subprocess.run(args, cwd=APP_DIR).returncode


def save_progress(progress: dict) -> None:
    PROGRESS_PATH.write_text(json.dumps(progress, indent=2) + "\n", encoding="utf-8")


def main() -> None:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--database", default="meds-graph", help="D1 database name (default: meds-graph)")
    parser.add_argument("--status", action="store_true", help="Print progress and exit without running anything")
    parser.add_argument("--reset", action="store_true", help="Clear recorded progress (does not undo the import)")
    parser.add_argument("--local", action="store_true", help="Target the local dev D1 database instead of --remote (for testing this script)")
    args = parser.parse_args()

    if args.reset:
        if PROGRESS_PATH.exists():
            PROGRESS_PATH.unlink()
        print("Progress cleared.")
        return

    manifest = load_manifest()
    progress = load_progress()
    progress.setdefault("cleared", False)
    completed = set(progress["completed_days"])
    pending = [day for day in manifest["days"] if day["day"] not in completed]

    print(f"Manifest: {len(manifest['days'])} day(s), {manifest['total_estimated_writes']:,} total estimated writes.")
    print(f"Completed: {sorted(completed) or 'none'}.")

    if args.status:
        if pending:
            print(f"Next pending day: {pending[0]['day']} ({pending[0]['file']}, ~{pending[0]['estimated_writes']:,} writes).")
        else:
            print("All days complete.")
        return

    if not pending:
        print("All days complete. Nothing to do.")
        return

    if not progress.get("cleared", False):
        print("First run: clearing existing nodes/edges/node_search before the full-data import")
        print("(replaces the sample graph; node ids overlap, so this must run before day 1)...")
        for table in ("edges", "node_search", "nodes"):
            returncode = run_wrangler(args.database, args.local, command=f"DELETE FROM {table};")
            if returncode != 0:
                sys.exit(f"Failed to clear table {table}. Nothing was imported; re-run this script to retry.")
        progress["cleared"] = True
        save_progress(progress)
        print("Existing data cleared.")

    day = pending[0]
    sql_path = IMPORT_DIR / day["file"]
    print(f"Running day {day['day']}/{len(manifest['days'])}: {day['file']} (~{day['estimated_writes']:,} estimated writes)...")

    returncode = run_wrangler(args.database, args.local, file=sql_path)
    if returncode != 0:
        sys.exit(f"Import failed for day {day['day']}. Progress not recorded; re-run this script to retry.")

    completed.add(day["day"])
    progress["completed_days"] = sorted(completed)
    save_progress(progress)
    print(f"Day {day['day']} complete and recorded in {PROGRESS_PATH}.")

    remaining = len(manifest["days"]) - len(completed)
    if remaining > 0:
        print(f"{remaining} day(s) remaining. Re-run this script (on the next UTC day, if on the free plan) to continue.")
    else:
        print("Import complete.")


if __name__ == "__main__":
    main()
