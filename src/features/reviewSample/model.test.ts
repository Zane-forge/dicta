import { describe, expect, it } from "vitest";
import { annotate, lesson, searchLesson } from "./model";
import section from "../../../public/content/cet4y202606/t1s1.json";
import paper from "../../../public/content/papers/cet4y202606/cet4y202606-t1-p1-q1-7.json";

describe("四级复盘单篇样稿", () => {
  it("正文与章节相同，音频窗口按顺序且不进入下一篇", () => {
    const block = paper.blocks[0];
    expect(lesson.groupId).toEqual(paper.id);
    expect(lesson.audio).toEqual(paper.audio);
    expect(lesson.sentences.map(l => l.text)).toEqual(
      section.sentences.filter(l => l.start < block.passageAudio.end).map(l => l.text),
    );
    let end = 0;
    for (const [i, l] of lesson.sentences.entries()) {
      expect(l.index).toBe(i);
      expect(l.start).toBeGreaterThanOrEqual(end);
      expect(l.end).toBeGreaterThan(l.start);
      end = l.end;
      expect([l.zh,l.grammar,l.listening,l.phrase,l.meaning].every(Boolean)).toBe(true);
    }
    expect(lesson.questions).toHaveLength(block.questions.length);
    for (const q of lesson.questions) {
      expect(q.spoken[0]).toBeGreaterThan(end);
      expect(q.spoken[1]).toBeGreaterThan(q.spoken[0]);
      end = q.spoken[1];
    }
    expect(end).toBeLessThan(block.passageAudio.end);
  });

  it.each(lesson.questions)("第 $number 题答案、逐项解释、原文高亮与回听引用一致", q => {
    const source = paper.blocks[0].questions.find(o => o.numbers[0] === q.number)!;
    expect(q.prompt).toEqual(source.prompt);
    expect(q.answer).toBe(source.answers[0]);
    expect(q.evidence).toEqual(source.sentenceRefs.map(r=>r.sentenceIndex));
    expect(q.options.map(({key,text})=>({key,text}))).toEqual(source.options);
    expect(q.options.every(o=>o.reason && o.zh && o.tag)).toBe(true);
    for (const item of [...q.options,...q.guidedQA]) {
      expect(item.refs.length).toBeGreaterThan(0);
      for (const index of item.refs) expect(lesson.sentences[index]).toBeDefined();
    }
    for (const i of q.evidence) {
      expect(q.clip).toEqual([lesson.sentences[i].start,lesson.sentences[i].end]);
    }
    for (const line of lesson.sentences) {
      const marks = q.marks.filter(m=>m.index===line.index);
      const pieces = annotate(line.text,marks);
      expect(pieces.map(p=>p.text).join("")).toBe(line.text);
      expect(pieces.filter(p=>p.mark)).toHaveLength(marks.length);
      for (const m of marks) if (m.role==="answer") {
        expect(q.evidence).toContain(m.index);
        expect(m.option).toBe(q.answer);
      }
    }
    for (const pair of q.pairs) expect(lesson.sentences[pair.index].text).toContain(pair.phrase);
  });

  it("按英文和中文查本篇讲解，歧义词不强行高亮", () => {
    expect(searchLesson("Instead").sentences.some(s=>s.index===3)).toBe(true);
    expect(searchLesson("邻居").questions.length).toBeGreaterThan(0);
    expect(annotate("one one",[{...lesson.questions[0].marks[0],quote:"one"}])).toEqual([{text:"one one"}]);
  });
});
