#!/usr/bin/env python3
"""Validate and publish IELTS (Cam 16-20) review JSON files to public/content/papers/reviews/ielts-v1/."""

from __future__ import annotations

import datetime as dt
import importlib.util
import json
import os
import sys
from pathlib import Path


ROOT = Path(__file__).resolve().parents[2]
WORK_DIR = ROOT / "outputs" / "ielts-production-v1"
INPUT_DIR = WORK_DIR / "input"
OUTPUT_DIR = WORK_DIR / "output"
VALIDATE_PATH = ROOT / "docs" / "copilot-production" / "ielts" / "validate_ielts.py"
PUBLISH_DIR = ROOT / "public" / "content" / "papers" / "reviews" / "ielts-v1"


def load_validator():
    spec = importlib.util.spec_from_file_location("ielts_validate", VALIDATE_PATH)
    if spec is None or spec.loader is None:
        raise RuntimeError(f"无法加载校验器: {VALIDATE_PATH}")
    mod = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(mod)
    return mod


def atomic_write(path: Path, text: str) -> None:
    path.parent.mkdir(parents=True, exist_ok=True)
    tmp = path.with_name(f".{path.name}.{os.getpid()}.tmp")
    tmp.write_text(text, encoding="utf-8")
    os.replace(tmp, path)


def main() -> int:
    validator = load_validator()
    input_files = sorted(INPUT_DIR.glob("*.json"))
    output_files = sorted(OUTPUT_DIR.glob("*.json"))
    if not input_files or len(input_files) != len(output_files):
        print(
            f"错误：输入({len(input_files)})与成品({len(output_files)})数量不一致，中止发布。",
            file=sys.stderr,
        )
        return 1

    PUBLISH_DIR.mkdir(parents=True, exist_ok=True)
    groups: dict[str, dict[str, object]] = {}
    published_names: set[str] = {"manifest.json"}
    total_q_numbers = 0

    for inp_path in input_files:
        pid = inp_path.stem
        out_path = OUTPUT_DIR / f"{pid}.json"
        if not out_path.exists():
            print(f"错误：缺少成品 {out_path}", file=sys.stderr)
            return 1
        base = json.loads(inp_path.read_text(encoding="utf-8-sig"))
        doc = json.loads(out_path.read_text(encoding="utf-8-sig"))
        validator.validate(doc, base)

        q_numbers: list[int] = []
        for q in doc["questions"]:
            q_numbers.extend(q["numbers"])
        total_q_numbers += len(q_numbers)

        target = PUBLISH_DIR / f"{pid}.json"
        atomic_write(target, json.dumps(doc, ensure_ascii=False, separators=(",", ":")) + "\n")
        published_names.add(target.name)
        groups[pid] = {
            "id": pid,
            "blockKinds": doc["blockKinds"],
            "questionNumbers": q_numbers,
        }

    # Remove stale json files in publish dir
    for existing in PUBLISH_DIR.glob("*.json"):
        if existing.name not in published_names:
            existing.unlink()

    manifest = {
        "schemaVersion": 1,
        "generatedAt": dt.datetime.now(dt.timezone.utc).isoformat(timespec="milliseconds").replace("+00:00", "Z"),
        "groups": groups,
    }
    atomic_write(PUBLISH_DIR / "manifest.json", json.dumps(manifest, ensure_ascii=False, indent=2) + "\n")

    print(f"已发布 {len(groups)} 个雅思题组（共 {total_q_numbers} 个题号）至 {PUBLISH_DIR}")
    return 0


if __name__ == "__main__":
    sys.exit(main())
