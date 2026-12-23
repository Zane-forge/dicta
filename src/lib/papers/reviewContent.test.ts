/// <reference types="node" />
import { readFileSync, readdirSync } from "node:fs";
import { afterEach, describe, expect, it, vi } from "vitest";
import {
  buildSentenceMap, clearReviewContentCache, isReviewIndex, isReviewLesson, loadReviewIndex,
  loadReviewLesson, resolveGroupReviewEntries, resolveReview, ReviewLoadError,
} from "./reviewContent";

const dir = new URL("../../../public/content/papers/reviews/v1/", import.meta.url);
const base = "/content/papers/reviews/v1";
function read(name: string): unknown {
  return JSON.parse(readFileSync(new URL(`${name}.json`, dir), "utf8"));
}

function publishedLesson(id: string) {
  const data = read(id);
  if (!isReviewLesson(data)) throw new Error(`Invalid published lesson: ${id}`);
  return data;
}

const first = "cet4y202606-t1s1-q1-2";
const lesson = publishedLesson(first);
const index = {
  schemaVersion: 1,
  generatedAt: "2026-12-23T00:00:00.000Z",
  groups: { [lesson.groupId]: [{ id: first, questionNumbers: [1, 2] }] },
};

describe("四六级复盘发布产物", () => {
  it("48 个题组、120 篇、400 个唯一映射，题号和全部句子引用可回查", () => {
    const manifest = read("manifest");
    if (!isReviewIndex(manifest)) throw new Error("Invalid published manifest");
    const groups = Object.keys(manifest.groups);
    expect(groups).toHaveLength(48);
    expect(groups).toEqual([...groups].sort());
    const ids = new Set<string>();
    const mapped = new Set<string>();
    let nonzero = 0;
    for (const [groupId, entries] of Object.entries(manifest.groups)) {
      const firstNumbers = entries.map(entry => entry.questionNumbers[0]);
      expect(firstNumbers).toEqual([...firstNumbers].sort((a, b) => a - b));
      for (const entry of entries) {
        expect(ids.has(entry.id)).toBe(false);
        ids.add(entry.id);
        const doc = publishedLesson(entry.id);
        expect([doc.groupId, doc.id]).toEqual([groupId, entry.id]);
        expect(doc.questions.map(q => q.number).sort((a, b) => a - b)).toEqual(entry.questionNumbers);
        const sentences = buildSentenceMap(doc);
        if (doc.sentences[0].index !== 0) nonzero++;
        const references = [...doc.guidedQA[0].refs];
        for (const q of doc.questions) {
          const key = `${groupId}/${q.number}`;
          expect(mapped.has(key)).toBe(false);
          mapped.add(key);
          references.push(...q.evidence, ...q.options.flatMap(o => o.refs), ...q.guidedQA.flatMap(qa => qa.refs),
            ...q.marks.map(m => m.index), ...q.pairs.map(p => p.index));
        }
        for (const ref of references) expect(sentences.get(ref)?.index).toBe(ref);
      }
    }
    expect(ids.size).toBe(120);
    expect(mapped.size).toBe(400);
    expect(nonzero).toBe(72);
    expect(readdirSync(dir).filter(n => n.endsWith(".json")).sort()).toEqual(
      ["manifest.json", ...[...ids].map(id => `${id}.json`)].sort(),
    );
  });

  it("保留五处已复核的证据、音频边界及空数组", () => {
    const q2 = lesson.questions.find(q => q.number === 2)!;
    expect(q2.evidence).toEqual([8]);
    expect(q2.guidedQA[0].refs).toEqual(expect.arrayContaining([7, 8]));
    const second = publishedLesson("cet4y202412-t2s1-q3-4");
    expect(second.questions.find(q => q.number === 3)?.evidence).toEqual([11, 12]);
    expect(second.passageAudio.start).toBe(129.11);
    expect(publishedLesson("cet4y202506-t2s1-q1-2").questions.find(q => q.number === 1)?.evidence).toEqual([0, 1, 2, 6]);
    const q4 = publishedLesson("cet4y202412-t1s1-q3-4").questions.find(q => q.number === 4)!;
    expect(q4.options.find(o => o.key === "C")?.refs).toEqual([]);
    expect(publishedLesson("cet6y202412-t2s1-q5-8").questions.find(q => q.number === 5)?.pairs).toEqual([]);
  });

  it("拒绝重复和无效引用，兼容可选的口播区间", () => {
    const doc = structuredClone(lesson);
    doc.questions[0].spoken = [70, 73];
    expect(isReviewLesson(doc)).toBe(true);
    doc.questions[0].marks[0].quote = "missing quote";
    expect(isReviewLesson(doc)).toBe(false);
    expect(isReviewLesson({ ...lesson, sentences: [...lesson.sentences, lesson.sentences[0]] })).toBe(false);
    expect(isReviewLesson({ ...lesson, guidedQA: [{ ...lesson.guidedQA[0], refs: [9999] }] })).toBe(false);
    const entry = index.groups[lesson.groupId][0];
    expect(isReviewIndex({ ...index, groups: { g: [entry, { ...entry, id: "another" }] } })).toBe(false);
  });
});

function mockFetch() {
  const mock = vi.fn<typeof fetch>();
  vi.stubGlobal("fetch", mock);
  return mock;
}

function deferredResponse() {
  let finish!: (response: Response) => void;
  const pending = new Promise<Response>(resolve => { finish = resolve; });
  return { pending, finish };
}

afterEach(() => {
  clearReviewContentCache();
  vi.unstubAllGlobals();
});

describe("复盘按需加载", () => {
  it("并发共用索引、按篇请求，缓存可清空", async () => {
    const mock = mockFetch().mockResolvedValueOnce(Response.json(index)).mockResolvedValueOnce(Response.json(lesson));
    const [one, two] = await Promise.all([resolveReview(lesson.groupId, 1), resolveReview(lesson.groupId, 2)]);
    expect(mock.mock.calls).toEqual([[`${base}/manifest.json`], [`${base}/${first}.json`]]);
    expect(one?.lesson).toBe(two?.lesson);
    expect(two?.question.number).toBe(2);
    expect(two?.sentenceByIndex.get(8)).toEqual(lesson.sentences.find(s => s.index === 8));
    expect(two?.lessonsInGroup).toBe(await resolveGroupReviewEntries(lesson.groupId));
    expect(await loadReviewLesson(first)).toBe(one?.lesson);
    expect(mock).toHaveBeenCalledTimes(2);
    clearReviewContentCache();
    mock.mockResolvedValueOnce(Response.json(index)).mockResolvedValueOnce(Response.json(lesson));
    expect((await resolveReview(lesson.groupId, 1))?.question.number).toBe(1);
    expect(mock).toHaveBeenCalledTimes(4);
  });

  it.each(["索引", "单篇"])("%s 的一个调用方取消，另一方仍可读取并缓存", async kind => {
    const request = deferredResponse();
    const mock = mockFetch().mockReturnValueOnce(request.pending);
    const load = kind === "索引" ? loadReviewIndex : (signal?: AbortSignal) => loadReviewLesson(first, signal);
    const controller = new AbortController();
    const cancelled = load(controller.signal);
    const other = load();
    controller.abort();
    await expect(cancelled).rejects.toMatchObject({ name: "AbortError" });
    request.finish(Response.json(kind === "索引" ? index : lesson));
    expect(await other).toBe(await load());
    await expect(load(controller.signal)).rejects.toMatchObject({ name: "AbortError" });
    expect(mock).toHaveBeenCalledTimes(1);
  });

  it("组或题未收录时返回 null，只读取索引", async () => {
    const mock = mockFetch().mockResolvedValueOnce(Response.json(index));
    expect(await resolveGroupReviewEntries("missing")).toBeNull();
    expect(await resolveReview("constructor", 1)).toBeNull();
    expect(await resolveReview(lesson.groupId, 999)).toBeNull();
    expect(mock.mock.calls).toEqual([[`${base}/manifest.json`]]);
  });

  it("损坏的索引和单篇 JSON 均透传 corrupt，并可重试", async () => {
    mockFetch().mockResolvedValueOnce(new Response("{")).mockResolvedValueOnce(Response.json(index))
      .mockResolvedValueOnce(new Response("")).mockResolvedValueOnce(Response.json({ ...lesson, questions: null }))
      .mockResolvedValueOnce(Response.json(lesson));
    const resolve = () => resolveReview(lesson.groupId, 2);
    await expect(resolve()).rejects.toMatchObject({ code: "corrupt" });
    await expect(resolve()).rejects.toMatchObject({ code: "corrupt" });
    await expect(resolve()).rejects.toMatchObject({ code: "corrupt" });
    expect((await resolve())?.question.number).toBe(2);
  });

  it("索引与内容的 ID、组或题号矛盾时报告损坏", async () => {
    const mock = mockFetch();
    for (const doc of [{ ...lesson, id: "other" }, { ...lesson, groupId: "other" },
      { ...lesson, questions: lesson.questions.filter(q => q.number !== 2) }]) {
      clearReviewContentCache();
      mock.mockResolvedValueOnce(Response.json(index)).mockResolvedValueOnce(Response.json(doc));
      await expect(resolveReview(lesson.groupId, 2)).rejects.toMatchObject({ code: "corrupt" });
      mock.mockResolvedValueOnce(Response.json(lesson));
      expect((await resolveReview(lesson.groupId, 2))?.question.number).toBe(2);
    }
  });

  it("网络异常、503、404 均透传，对同一题重试后成功", async () => {
    const mock = mockFetch().mockRejectedValueOnce(new TypeError("offline")).mockResolvedValueOnce(Response.json(index))
      .mockResolvedValueOnce(new Response(null, { status: 503 })).mockResolvedValueOnce(new Response(null, { status: 404 }))
      .mockResolvedValueOnce(Response.json(lesson));
    const resolve = () => resolveReview(lesson.groupId, 1);
    await expect(resolve()).rejects.toMatchObject({ code: "network" });
    await expect(resolve()).rejects.toMatchObject({ code: "network", status: 503 });
    await expect(resolve()).rejects.toMatchObject({ code: "not_found", status: 404 });
    expect((await resolve())?.lesson.id).toBe(first);
    expect(mock).toHaveBeenCalledTimes(5);
  });

  it("清除缓存前的请求失败不会驱逐其后的请求", async () => {
    const stale = deferredResponse();
    const mock = mockFetch().mockReturnValueOnce(stale.pending).mockResolvedValueOnce(Response.json(index));
    const old = loadReviewIndex();
    clearReviewContentCache();
    const fresh = await loadReviewIndex();
    stale.finish(Response.json({}));
    await expect(old).rejects.toBeInstanceOf(ReviewLoadError);
    expect(await loadReviewIndex()).toBe(fresh);
    expect(mock).toHaveBeenCalledTimes(2);
  });
});
