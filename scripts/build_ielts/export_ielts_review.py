"""从剑 16–20 题库和精听章节导出雅思听力解析基础稿。"""

import argparse
from collections import defaultdict
from pathlib import Path
import sys

HERE = Path(__file__).resolve().parent
sys.path.insert(0, str(HERE.parent))
from catalog_io import read_json, write_json

ROOT = HERE.parents[1]
CONTENT = ROOT / "public/content"


def pick(obj, keys):
    return {key: obj[key] for key in keys.split()}


def questions(block, lines):
    kind = block["kind"]
    for section in block.get("sections", [block]):
        for raw in section["questions"]:
            start, end = raw["clipStart"], raw["clipEnd"]
            draft = pick(raw, "transcript trapDetail distractors")
            draft["evidenceHint"] = [s["index"] for s in lines if s["start"] < end and start < s["end"]]
            q = dict(kind=kind, instruction=block["instruction"], clip=[start, end], draft=draft)
            if kind == "choice":
                q.update(pick(raw, "numbers selectCount prompt answers options"))
            else:
                q["numbers"] = [raw["number"]]
                if kind == "completion":
                    q.update(pick(raw, "before after answer accepted"), heading=section.get("heading", ""))
                elif kind == "matching":
                    q.update(pick(raw, "prompt answer"), **pick(block, "boxTitle allowReuse"),
                             leadPrompt=block.get("leadPrompt", ""), optionPool=block["options"])
                elif kind == "map":
                    q.update(pick(raw, "prompt answer"), **pick(block, "mapTitle image letterRange"))
                else:
                    raise ValueError(f"未知题型 {kind}")
            yield q


def build_group(group, start, end, lines, maps):
    doc = pick(group, "id bookId bookNumber test part firstQuestion lastQuestion audio durationSec")
    blocks = group["blocks"]
    qs = [q for block in blocks for q in questions(block, lines)]
    indices = [s["index"] for s in lines if start <= (s["start"] + s["end"]) / 2 < end]
    for q in qs:
        indices.extend(q["draft"]["evidenceHint"])
    if not indices:
        raise ValueError(f"{group['id']} 无对应原文句子")
    low, high = min(indices), max(indices)
    selected = [pick(s, "index start end text") for s in lines if low <= s["index"] <= high]
    if [s["index"] for s in selected] != list(range(low, high + 1)):
        raise ValueError(f"{group['id']} 原始句索引不连续")
    kinds = list(dict.fromkeys(b["kind"] for b in blocks))
    doc.update(status="draft", passageAudio=dict(start=start, end=end), blockKinds=kinds,
               sentences=selected, questions=qs)
    if "map" in kinds:
        doc["mapContext"] = maps[group["id"]]
    return doc


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("output", type=Path)
    args = parser.parse_args()
    maps = read_json(ROOT / "docs/copilot-production/ielts/map-descriptions.json")
    chapters = defaultdict(list)
    for number in range(16, 21):
        for path in sorted((CONTENT / "papers" / f"cam{number}").glob("*.json")):
            group = read_json(path)
            if isinstance(group, dict) and "blocks" in group:
                chapters[group["bookId"], group["test"], group["part"]].append(group)

    drafts = []
    for (book, test, part), groups in chapters.items():
        lines = read_json(CONTENT / book / f"t{test}s{part}.json")["sentences"]
        groups.sort(key=lambda group: group["firstQuestion"])
        starts = [0] + [g["audioStartSec"] for g in groups[1:]]
        ends = starts[1:] + [groups[-1]["durationSec"]]
        for group, start, end in zip(groups, starts, ends):
            drafts.append(build_group(group, start, end, lines, maps))
    for doc in drafts:
        write_json(args.output / (doc["id"] + ".json"), doc)
    qs = [q for doc in drafts for q in doc["questions"]]
    print(f"导出 {len(drafts)} 个题组、{len(qs)} 个题对象、{sum(len(q['numbers']) for q in qs)} 个题号")


if __name__ == "__main__":
    main()
