"""Compare a smoke answer run with a saved answer report, question by question.

A change that only renames code or rewords text can still touch the files an
evaluation depends on. Instead of re-running a long evaluation, the smoke
subset (the first questions of the CI subset) is run again on the current
commit and compared with the saved report:

- retrieval and abstention fields must match exactly, because they are
  deterministic: gate passed, abstained, evidence in context;
- the model's citation counts are compared too, and every difference is
  listed, because a local model at temperature 0 can still vary.

The saved report stays valid only if every question matches. Usage:

    python scripts/compare_smoke.py --smoke reports/eval/smoke/answers-gemma4-e4b-text.json \
        --saved reports/eval/answers-gemma4-e4b-text.json --out reports/eval/smoke/equivalence.json
"""

from __future__ import annotations

import argparse
import json
import sys
from pathlib import Path

from provenance import provenance

DETERMINISTIC = ("gatePassed", "abstained", "evidenceInContext")
MODEL = ("cited", "citedPassageHits", "citedDocumentHits", "invalidCitations")


def compare(smoke: list[dict], saved: list[dict]) -> dict:
    """Per-question differences between two answer runs, keyed by question id and asker."""
    by_key = {(r["id"], r["asker"]): r for r in saved}
    differences = []
    missing = []
    for record in smoke:
        key = (record["id"], record["asker"])
        reference = by_key.get(key)
        if reference is None:
            missing.append(f"{key[0]}/{key[1]}")
            continue
        for field in (*DETERMINISTIC, *MODEL):
            if record.get(field) != reference.get(field):
                differences.append(
                    {
                        "question": key[0],
                        "asker": key[1],
                        "field": field,
                        "smoke": record.get(field),
                        "saved": reference.get(field),
                    }
                )
    return {
        "compared": len(smoke) - len(missing),
        "missing": missing,
        "differences": differences,
        "equivalent": not missing and not differences,
    }


def main() -> int:
    parser = argparse.ArgumentParser(description=__doc__.splitlines()[0])
    parser.add_argument("--smoke", required=True, type=Path)
    parser.add_argument("--saved", required=True, type=Path)
    parser.add_argument("--out", required=True, type=Path)
    args = parser.parse_args()
    smoke = json.loads(args.smoke.read_text(encoding="utf-8"))
    saved = json.loads(args.saved.read_text(encoding="utf-8"))
    result = compare(smoke["run"]["records"], saved["run"]["records"])
    report = {
        "context": provenance(),
        "smoke": {"file": args.smoke.as_posix(), "commit": smoke["context"]["commit"]},
        "saved": {"file": args.saved.as_posix(), "commit": saved["context"]["commit"]},
        **result,
    }
    args.out.parent.mkdir(parents=True, exist_ok=True)
    args.out.write_text(json.dumps(report, indent=2) + "\n", encoding="utf-8", newline="\n")
    verdict = "equivalent" if result["equivalent"] else f"{len(result['differences'])} difference(s)"
    print(f"{result['compared']} question(s) compared: {verdict}")
    return 0 if result["equivalent"] else 1


if __name__ == "__main__":
    sys.exit(main())
