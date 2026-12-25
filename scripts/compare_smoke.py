"""Compare a smoke evaluation run with a saved report, question by question.

A change that only renames code or rewords text can still touch the files an
evaluation depends on. Instead of re-running a long evaluation, the smoke
subset (the first questions of the CI subset) is run again on the current
commit and compared with the saved report:

- retrieval and abstention fields must match exactly, because they are
  deterministic: gate passed, abstained, evidence in context;
- the model's citation counts are compared too, and every difference is
  listed, because a local model at temperature 0 can still vary;
- for a retrieval run (--kind retrieval), the rank of the first relevant
  chunk and document must match for every question and search mode.

The saved report stays valid only if every deterministic field matches and
no record is missing. Model fields must match too, unless --repeat gives
further smoke runs made at the same commit: then the model fields may
differ from the saved report by no more than the fewest differences between
the smoke run and one of its repeats, the run-to-run variation of the model
itself. Usage:

    python scripts/compare_smoke.py --smoke reports/eval/smoke/answers-smoke.json \
        --saved reports/eval/answers-gemma4-e4b-text.json --out reports/eval/smoke/answers-equivalence.json \
        --repeat reports/eval/smoke/answers-smoke-r2.json --repeat reports/eval/smoke/answers-smoke-r3.json
"""

from __future__ import annotations

import argparse
import json
import sys
from pathlib import Path

from provenance import provenance

DETERMINISTIC = ("gatePassed", "abstained", "evidenceInContext")
MODEL = ("cited", "citedPassageHits", "citedDocumentHits", "invalidCitations")
#: Per kind of run: the fields that identify a record and the fields compared.
KINDS = {
    "answers": (("id", "asker"), (*DETERMINISTIC, *MODEL)),
    "retrieval": (("id", "mode"), ("rank", "docRank")),
}


def records(report: dict, kind: str) -> list[dict]:
    """The per-question records of a saved run: answers, or retrieval outcomes of every mode."""
    if kind == "retrieval":
        return [o for mode in report["run"]["modes"].values() for o in mode["outcomes"]]
    return report["run"]["records"]


def compare(smoke: list[dict], saved: list[dict], kind: str = "answers") -> dict:
    """Per-question differences between two runs of the same kind."""
    key_fields, fields = KINDS[kind]
    by_key = {tuple(r[k] for k in key_fields): r for r in saved}
    differences = []
    missing = []
    for record in smoke:
        key = tuple(record[k] for k in key_fields)
        reference = by_key.get(key)
        if reference is None:
            missing.append("/".join(map(str, key)))
            continue
        for field in fields:
            if record.get(field) != reference.get(field):
                differences.append(
                    {
                        **dict(zip(key_fields, key, strict=True)),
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


def model_noise(smoke: list[dict], repeats: list[list[dict]]) -> int | None:
    """Fewest model-field differences between the smoke run and a repeat at the same commit."""
    if not repeats:
        return None
    return min(sum(d["field"] in MODEL for d in compare(r, smoke)["differences"]) for r in repeats)


def verdict(result: dict, noise: int | None) -> bool:
    """Equivalent when nothing is missing, every deterministic field matches, and model
    fields differ no more than the model's own run-to-run variation (none without repeats)."""
    if result["missing"]:
        return False
    deterministic = [d for d in result["differences"] if d["field"] not in MODEL]
    model = len(result["differences"]) - len(deterministic)
    return not deterministic and model <= (noise or 0)


def main() -> int:
    parser = argparse.ArgumentParser(description=__doc__.splitlines()[0])
    parser.add_argument("--smoke", required=True, type=Path)
    parser.add_argument("--saved", required=True, type=Path)
    parser.add_argument("--out", required=True, type=Path)
    parser.add_argument("--kind", choices=sorted(KINDS), default="answers")
    parser.add_argument(
        "--repeat", type=Path, action="append", default=[], help="smoke run repeated at the same commit"
    )
    args = parser.parse_args()
    smoke = json.loads(args.smoke.read_text(encoding="utf-8"))
    saved = json.loads(args.saved.read_text(encoding="utf-8"))
    smoke_records = records(smoke, args.kind)
    result = compare(smoke_records, records(saved, args.kind), args.kind)
    repeats = [json.loads(path.read_text(encoding="utf-8")) for path in args.repeat]
    noise = model_noise(smoke_records, [records(r, args.kind) for r in repeats])
    result["modelNoise"] = noise
    result["repeats"] = [
        {"file": p.as_posix(), "commit": r["context"]["commit"]} for p, r in zip(args.repeat, repeats, strict=True)
    ]
    result["equivalent"] = verdict(result, noise)
    report = {
        "context": provenance(),
        "kind": args.kind,
        "smoke": {"file": args.smoke.as_posix(), "commit": smoke["context"]["commit"]},
        "saved": {"file": args.saved.as_posix(), "commit": saved["context"]["commit"]},
        **result,
    }
    args.out.parent.mkdir(parents=True, exist_ok=True)
    args.out.write_text(json.dumps(report, indent=2) + "\n", encoding="utf-8", newline="\n")
    outcome = "equivalent" if result["equivalent"] else "not equivalent"
    print(
        f"{result['compared']} record(s) compared, {len(result['differences'])} difference(s), "
        f"model noise {noise}: {outcome}"
    )
    return 0 if result["equivalent"] else 1


if __name__ == "__main__":
    sys.exit(main())
