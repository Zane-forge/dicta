"""雅思解析校验器的离线单元测试。"""

from copy import deepcopy
import json
from pathlib import Path
import subprocess
import sys
from tempfile import TemporaryDirectory
import unittest

SPEC = Path(__file__).resolve().parents[2] / "docs/copilot-production/ielts"
sys.path.insert(0, str(SPEC))
from validate_ielts import validate


def guide(question, refs):
    return [dict(question=question, answer="听到方位词后再定位。", refs=refs)]


def option(key, text):
    return dict(key=key, text=text)


def fixture(kind, multi=False):
    pool = [option("A", "north gate"), option("B", "lake"), option("C", "bridge")]
    numbers = [15, 16] if multi else [15]
    raw = dict(kind=kind, numbers=numbers, clip=[3, 8], instruction="Listen.", draft={})
    if kind == "completion":
        raw.update(heading="", before="the ", after="", answer="gate", accepted=["gates"])
    elif kind == "choice":
        raw.update(selectCount=len(numbers), prompt="Where?", answers=["A", "C"] if multi else ["A"],
                   options=pool)
    elif kind == "matching":
        raw.update(boxTitle="Places", leadPrompt="", allowReuse=False, prompt="First stop",
                   answer="A", optionPool=pool)
    else:
        raw.update(mapTitle="Park", image="park.png", letterRange=["A", "B", "C"],
                   prompt="north gate", answer="A")
    lines = [dict(index=7, start=3, end=5, text="The north gate is by the gate."),
             dict(index=8, start=5, end=8, text="Cross the bridge.")]
    base = dict(id="group", bookId="cam20", bookNumber=20, test=1, part=2, firstQuestion=15,
                lastQuestion=numbers[-1], audio="park.mp3", durationSec=15,
                passageAudio=dict(start=3, end=12), blockKinds=[kind], status="draft",
                sentences=lines, questions=[raw])
    if kind == "map":
        base["mapContext"] = dict(labels={"A": "北门", "B": "湖", "C": "桥"})
    doc = deepcopy(base)
    del doc["status"]
    doc.update(edition="剑桥雅思 20", sectionName="Part 2", titleEn="Park", titleZh="公园",
               summary="介绍公园路线。", difficulty="基础",
               guidedQA=guide("帮我讲讲这段原文", [7, 8]),
               structure=[dict(label="路线", detail="从北门到桥。", start=7, end=8)])
    for s in doc["sentences"]:
        s.update(zh="朝北门走。", phrase="方向", meaning="含义", grammar="祈使句", listening="留意方位")
    q, = doc["questions"]
    del q["draft"]
    evidence = [7, 8] if multi else [7]
    mark = dict(index=7, role="answer", option="ANSWER" if kind == "completion" else "A",
                quote="north gate", reason="说明方位。")
    q.update(promptZh="目的地在哪里？", listen="留意方位。", strategy="顺着路线听。",
             evidence=evidence.copy(), guidedQA=guide("这道题应该怎么听？", evidence.copy()),
             marks=[mark], pairs=[dict(index=7, phrase="north gate", equivalent="gate", note="对应北门")])
    if kind == "completion":
        q.update(answerZh="门", grammarNote="名词", distractors=[dict(text="bridge", reason="下一站", refs=[8])])
    elif kind == "choice":
        for opt, indices in zip(q["options"], [[7], [], [8] if multi else []]):
            opt.update(zh="地点", tag="定位", reason="按方位判断", refs=indices)
    elif kind == "matching":
        q.update(answerText="north gate", answerZh="北门", optionReasons=[
            dict(key=key, zh="地点", tag="定位", reason="按方位判断", refs=[7]) for key in ("A", "B")])
    else:
        q.update(answerZh="北门", route="由桥向北，到达 A。", distractors=[dict(key="B", reason="在湖边", refs=[8])])
    return doc, base


class ReviewTests(unittest.TestCase):
    def test_valid(self):
        for kind in ("completion", "choice", "matching", "map"):
            with self.subTest(kind=kind):
                self.assertEqual(validate(*fixture(kind)), (2, 1, 1))
        self.assertEqual(validate(*fixture("choice", multi=True)), (2, 1, 2))

    def test_reject_edits(self):
        # 每例只修改一个字段；从同一份合法成品重新开始。
        cases = [
            ("completion", "questions.0.answer", "lake"),
            ("completion", "questions.0.accepted", []),
            ("choice", "questions.0.answers", ["C", "A"]),
            ("choice", "questions.0.numbers", [16, 15]),
            ("choice", "questions.0.options.0.key", "B"),
            ("matching", "questions.0.optionPool.1.text", "park"),
            ("map", "mapContext.labels.A", "南门"),
            ("map", "blockKinds", ["matching"]),
            ("map", "sentences.0.index", 0),
            ("map", "structure.0.end", 7),
            ("map", "structure.0.start", False),
            ("map", "questions.0.evidence", [9]),
            ("choice", "questions.0.options.2.refs", [7]),
            ("choice", "questions.0.options.2.refs", []),
            ("choice", "questions.0.guidedQA.0.refs", [7]),
            ("choice", "questions.0.guidedQA.0.refs", [8, 7]),
            ("choice", "questions.0.guidedQA.0.refs", [7, 7, 8]),
            ("completion", "guidedQA", []),
            ("completion", "questions.0.guidedQA.0.question", "这道题应该怎么听?"),
            ("completion", "questions.0.grammarNote", " "),
            ("completion", "questions.0.marks.0.quote", "gate"),
            ("completion", "questions.0.marks.0.quote", "Gate"),
            ("completion", "questions.0.marks.0.option", "A"),
            ("completion", "questions.0.evidence", [8]),
            ("choice", "questions.0.marks.0.option", "B"),
            ("map", "questions.0.marks.0.option", "D"),
            ("matching", "questions.0.marks.0.role", "trap"),
            ("matching", "questions.0.optionReasons.0.refs", [8]),
            ("matching", "questions.0.optionReasons.1.key", "A"),
            ("matching", "questions.0.answerText", "lake"),
            ("matching", "questions.0.pairs.0.equivalent", "lake"),
            ("choice", "questions.0.pairs.0.index", 8),
            ("map", "questions.0.distractors.0.key", "A"),
            ("completion", "questions.0.distractors.0.refs", [99]),
            ("map", "questions.0.route", None),
            ("map", "questions.0.route", "由桥向北，到达 B。"),
            ("map", "questions.0.spoken", [3, 4]),
            ("matching", "questions.0.draft", {}),
            ("choice", "status", "draft"),
        ]
        for kind, path, value in cases:
            with self.subTest(kind=kind, path=path, value=value):
                doc, base = fixture(kind, multi=kind == "choice")
                obj = doc
                *parents, key = path.split(".")
                for part in parents:
                    obj = obj[int(part)] if isinstance(obj, list) else obj[part]
                obj[key] = value
                with self.assertRaises(ValueError):
                    validate(doc, base)

    def test_answer_mark_outside_evidence(self):
        doc, base = fixture("map")
        doc["questions"][0]["marks"][0].update(index=8, quote="bridge")
        with self.assertRaisesRegex(ValueError, "标注错位"):
            validate(doc, base)

    def test_question_order(self):
        doc, base = fixture("completion")
        for obj in (doc, base):
            obj["lastQuestion"] = 16
            obj["questions"].append(dict(deepcopy(obj["questions"][0]), numbers=[16]))
        self.assertEqual(validate(doc, base), (2, 2, 2))
        doc["questions"].reverse()
        with self.assertRaisesRegex(ValueError, "numbers"):
            validate(doc, base)

    def test_overlapping_marks(self):
        doc, base = fixture("completion")
        marks = doc["questions"][0]["marks"]
        marks.append(dict(marks[0], quote="north"))
        with self.assertRaisesRegex(ValueError, "重叠"):
            validate(doc, base)
        marks[1].update(index=8, quote="bridge", role="trap", option="TRAP")
        self.assertEqual(validate(doc, base), (2, 1, 1))

    def test_cli(self):
        with TemporaryDirectory() as tmp:
            source, result = (Path(tmp) / name for name in ("source", "result"))
            source.mkdir()
            result.mkdir()
            doc, base = fixture("map")
            (source / "group.json").write_text(json.dumps(base), encoding="utf-8")
            path = result / "group.json"
            path.write_text(json.dumps(doc), encoding="utf-8")
            cmd = [sys.executable, str(SPEC / "validate_ielts.py"), str(source)]
            for target in (path, result):
                self.assertEqual(subprocess.run([*cmd, target, "--all"], capture_output=True).returncode, 0)
            (source / "extra.json").write_text(json.dumps(dict(base, id="extra")), encoding="utf-8")
            self.assertEqual(subprocess.run([*cmd, result, "--all"], capture_output=True).returncode, 1)
            path.write_text("{}", encoding="utf-8")
            self.assertEqual(subprocess.run([*cmd, path], capture_output=True).returncode, 1)


if __name__ == "__main__":
    unittest.main()
