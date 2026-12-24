import { describe, expect, it } from "vitest";
import type { KeyValueStorage } from "../storage";
import { copy, dialoguePartLabel } from "../../copy";
import { listeningKindEnabled, listeningKindsForExam } from "./kinds";
import { parseCreateDialogue, parseDialogueJob, parseDialogueJobList, parseDialoguePart } from "./parse";
import {
  readActiveDialogueJob,
  readDialoguePart,
  readLastListeningKind,
  writeActiveDialogueJob,
  writeDialoguePart,
  writeLastListeningKind,
} from "./progress";
import { buildDialogueSection, sentenceFromMasked } from "./sentence";
import { evaluateStagedReveal, projectStagedRevealJob } from "./stagedReveal";
import type { DialogueJobView, DialoguePartPayload } from "./types";

function memoryStorage(): KeyValueStorage & { raw: Map<string, string> } {
  const raw = new Map<string, string>();
  return {
    raw,
    getItem: (key) => raw.get(key) ?? null,
    setItem: (key, value) => {
      raw.set(key, value);
    },
  };
}

describe("dialogue practice adapters", () => {
  it("offers the exam's listening types and enables dialogue, news, passage, and lecture", () => {
    expect(listeningKindsForExam("ielts")).toEqual(["dialogue", "passage"]);
    expect(listeningKindsForExam("cet4")).toEqual(["news", "dialogue", "passage"]);
    expect(listeningKindsForExam("cet6")).toEqual(["dialogue", "passage", "lecture"]);
    expect(listeningKindEnabled("dialogue")).toBe(true);
    expect(listeningKindEnabled("news")).toBe(true);
    expect(listeningKindEnabled("passage")).toBe(true);
    expect(listeningKindEnabled("lecture")).toBe(true);
  });

  it("places blanks on the mask in order and does not keep the answer", () => {
    const sentence = sentenceFromMasked({
      index: 0,
      audioUrl: "/api/ai-dialogues/job/audio/clips/part-1-00.mp3",
      start: 0,
      end: 3,
      maskedText: "Could we move the ____ to Friday?",
      blanks: [
        {
          id: "later",
          kind: "frequent",
          questionNo: null,
          charStart: 90,
          charEnd: 99,
        },
        {
          id: "s0-b1",
          kind: "frequent",
          questionNo: null,
          charStart: 18,
          charEnd: 29,
        },
      ],
    });
    expect(sentence.blanks).toHaveLength(1);
    expect(sentence.blanks[0]).toMatchObject({ id: "s0-b1", answer: "", accepted: [] });
    expect(sentence.text.slice(sentence.blanks[0]!.charStart, sentence.blanks[0]!.charEnd)).toBe("____");
  });

  it("drops titles and answers before they reach the page", () => {
    const job = parseDialogueJob({
      jobId: "job",
      exam: "ielts",
      status: "generating",
      uiState: "ready",
      playableParts: [1],
      failedParts: [],
      canRetry: false,
      parts: [
        { partNo: 1, status: "ready", title: "Zebra Workshop", failureReason: null },
        { partNo: 2, status: "pending", title: null },
        { partNo: 3, status: "synthesizing", title: "Lecture theme" },
      ],
    });
    expect(job?.parts.map((part) => part.status)).toEqual(["ready", "pending", "synthesizing"]);
    expect(JSON.stringify(job)).not.toContain("Zebra");
    expect(JSON.stringify(job)).not.toContain("Lecture");

    const part = parseDialoguePart({
      jobId: "job",
      partNo: 1,
      title: "Zebra Workshop",
      voice: { A: "secret" },
      sentences: [
        {
          index: 0,
          audioUrl: "/audio.mp3",
          start: 0,
          end: 1,
          maskedText: "Move the ____.",
          blanks: [{ id: "b", kind: "frequent", questionNo: null, charStart: 9, charEnd: 20, answer: "appointment", notePrompt: "the theme" }],
        },
      ],
    });
    expect(JSON.stringify(part)).not.toContain("Zebra");
    expect(JSON.stringify(part)).not.toContain("appointment");
    expect(JSON.stringify(part)).not.toContain("secret");
    expect(JSON.stringify(part)).not.toContain("theme");
  });

  it("keeps each exam, task and part progress separate", () => {
    const storage = memoryStorage();
    writeActiveDialogueJob("ielts", "job-a", storage);
    writeActiveDialogueJob("cet4", "job-b", storage);
    writeDialoguePart(
      "job-a",
      1,
      {
        screen: "practice",
        mode: "normal",
        progress: {
          currentIndex: 2,
          inputs: { b: "move" },
          firstResults: {},
          retryResults: {},
          revealed: [],
          completedAt: null,
        },
        revealed: [],
      },
      storage,
    );
    writeDialoguePart(
      "job-a",
      2,
      {
        screen: "result",
        mode: "retry",
        progress: {
          currentIndex: 0,
          inputs: {},
          firstResults: {},
          retryResults: {},
          revealed: [],
          completedAt: "2026-12-18T00:00:00.000Z",
        },
        revealed: [],
      },
      storage,
    );
    expect(readActiveDialogueJob("ielts", storage)).toBe("job-a");
    expect(readActiveDialogueJob("cet4", storage)).toBe("job-b");
    expect(readActiveDialogueJob("cet6", storage)).toBeNull();
    expect(readDialoguePart("job-a", 1, storage).progress.currentIndex).toBe(2);
    expect(readDialoguePart("job-a", 2, storage).screen).toBe("result");
    expect(readDialoguePart("job-a", 3, storage).progress.currentIndex).toBe(0);
  });

  it("builds a section without a material title", () => {
    const part: DialoguePartPayload = {
      jobId: "job",
      partNo: 1,
      sentences: [
        {
          index: 0,
          audioUrl: "/clip.mp3",
          start: 0,
          end: 1,
          maskedText: "Hello ____.",
          blanks: [{ id: "b", kind: "frequent", questionNo: null, charStart: 6, charEnd: 10 }],
        },
      ],
    };
    const section = buildDialogueSection(part, new Map());
    expect(section.title).toBe("");
    expect(section.sentences[0]?.text).toBe("Hello ____.");
    expect(section.sentences[0]?.blanks[0]?.answer).toBe("");
  });

  it("parses job history lists without leaking titles and labels parts as Test 1/2/3", () => {
    const list = parseDialogueJobList({
      jobs: [
        {
          jobId: "job-2",
          exam: "ielts",
          status: "completed",
          uiState: "ready",
          playableParts: [1, 2, 3],
          failedParts: [],
          canRetry: false,
          createdAt: "2026-12-19T06:00:00.000Z",
          parts: [
            { partNo: 1, status: "ready", title: "Secret Topic", failureReason: null },
            { partNo: 2, status: "ready", title: "Hidden", failureReason: null },
            { partNo: 3, status: "ready", title: "Private", failureReason: null },
          ],
        },
      ],
    });
    expect(list).toHaveLength(1);
    expect(list?.[0]?.jobId).toBe("job-2");
    expect(JSON.stringify(list)).not.toContain("Secret");
    expect([dialoguePartLabel(1), dialoguePartLabel(2), dialoguePartLabel(3)]).toEqual(["Test 1", "Test 2", "Test 3"]);
  });

  it("parses stagedReveal metadata without leaking title or answer fields", () => {
    const parsed = parseCreateDialogue({
      ok: true,
      jobId: "job-pref-1",
      exam: "ielts",
      status: "completed",
      uiState: "ready",
      playableParts: [1, 2, 3],
      failedParts: [],
      canRetry: false,
      stagedReveal: true,
      revealDurationMs: 15000,
      parts: [
        { partNo: 1, status: "ready", title: "Hidden Scene 1", answer: "secret", failureReason: null },
        { partNo: 2, status: "ready", title: "Hidden Scene 2", failureReason: null },
        { partNo: 3, status: "ready", title: "Hidden Scene 3", failureReason: null },
      ],
    });
    expect(parsed).not.toBeNull();
    expect(parsed?.ok).toBe(true);
    if (!parsed || !parsed.ok) return;
    expect(parsed.stagedReveal).toBe(true);
    expect(parsed.revealDurationMs).toBe(15000);
    expect(JSON.stringify(parsed)).not.toContain("Hidden Scene");
    expect(JSON.stringify(parsed)).not.toContain("secret");
  });

  it("steps through all fixed 15s staged reveal milestones and shows real ready state when inactive", () => {
    const readyJob: DialogueJobView = {
      jobId: "job-pref-2",
      exam: "cet4",
      kind: "dialogue",
      status: "completed",
      uiState: "ready",
      playableParts: [1, 2, 3],
      failedParts: [],
      canRetry: false,
      createdAt: "2026-12-24T08:00:00.000Z",
      parts: [
        { partNo: 1, status: "ready", failureReason: null },
        { partNo: 2, status: "ready", failureReason: null },
        { partNo: 3, status: "ready", failureReason: null },
      ],
    };

    // 0.0s - 2.5s: thinking, all pending
    const f0 = evaluateStagedReveal(0, 15000);
    expect(f0).toEqual({
      active: true,
      done: false,
      cue: { state: "thinking", label: copy.dialogueOrbThinking },
      partStatuses: ["pending", "pending", "pending"],
    });
    expect(projectStagedRevealJob(readyJob, f0).playableParts).toEqual([]);

    // 2.5s - 5.5s: planning, all pending
    const f1 = evaluateStagedReveal(2500, 15000);
    expect(f1.cue).toEqual({ state: "planning", label: copy.dialogueOrbPlanning });
    expect(f1.partStatuses).toEqual(["pending", "pending", "pending"]);

    // 5.5s - 8.5s: writing, all pending
    const f2 = evaluateStagedReveal(5500, 15000);
    expect(f2.cue).toEqual({ state: "writing", label: copy.dialogueOrbWriting });
    expect(f2.partStatuses).toEqual(["pending", "pending", "pending"]);

    // 8.5s - 11.5s: working Test 1
    const f3 = evaluateStagedReveal(8500, 15000);
    expect(f3.cue).toEqual({ state: "working", label: copy.dialogueOrbWorkingFirst });
    expect(f3.partStatuses).toEqual(["synthesizing", "pending", "pending"]);

    // 11.5s - 13.5s: Test 1 ready & clickable, Test 2 synthesizing
    const f4 = evaluateStagedReveal(11500, 15000);
    expect(f4.cue).toEqual({ state: "working", label: copy.dialogueOrbWorkingSecond });
    expect(f4.partStatuses).toEqual(["ready", "synthesizing", "pending"]);
    const proj4 = projectStagedRevealJob(readyJob, f4);
    expect(proj4.playableParts).toEqual([1]);
    expect(proj4.uiState).toBe("ready");

    // 13.5s - 15.0s: Test 1 & 2 ready, Test 3 synthesizing
    const f5 = evaluateStagedReveal(13500, 15000);
    expect(f5.cue).toEqual({ state: "working", label: copy.dialogueOrbWorkingThird });
    expect(f5.partStatuses).toEqual(["ready", "ready", "synthesizing"]);
    expect(projectStagedRevealJob(readyJob, f5).playableParts).toEqual([1, 2]);

    // >= 15.0s: done, real ready job returned unchanged
    const fDone = evaluateStagedReveal(15000, 15000);
    expect(fDone).toEqual({
      active: false,
      done: true,
      cue: null,
      partStatuses: ["ready", "ready", "ready"],
    });
    expect(projectStagedRevealJob(readyJob, fDone)).toBe(readyJob);

    // Refresh / switch set / return from Test 1 (frame=null) -> immediate real ready state without replaying
    expect(projectStagedRevealJob(readyJob, null)).toBe(readyJob);

    // Custom revealDurationMs scales proportionally (e.g. 3000ms -> 2300ms maps to 11500ms)
    const scaled = evaluateStagedReveal(2300, 3000);
    expect(scaled.partStatuses).toEqual(["ready", "synthesizing", "pending"]);

    // Single-speaker kinds use matching announcer/narrator/lecturer copy instead of dual-speaker copy
    expect(evaluateStagedReveal(3000, 15000, "news").cue?.label).toBe(copy.dialogueOrbPlanningMonologue);
    expect(evaluateStagedReveal(9000, 15000, "news").cue?.label).toBe(copy.dialogueOrbWorkingFirstNews);
    expect(evaluateStagedReveal(9000, 15000, "passage").cue?.label).toBe(copy.dialogueOrbWorkingFirstPassage);
    expect(evaluateStagedReveal(9000, 15000, "lecture").cue?.label).toBe(copy.dialogueOrbWorkingFirstLecture);
  });

  it("keeps active jobs and last-selected listening kind isolated per (exam, kind)", () => {
    const storage = memoryStorage();
    writeActiveDialogueJob("cet4", "job-cet4-dlg", storage, "dialogue");
    writeActiveDialogueJob("cet4", "job-cet4-news", storage, "news");
    expect(readActiveDialogueJob("cet4", storage, "dialogue")).toBe("job-cet4-dlg");
    expect(readActiveDialogueJob("cet4", storage, "news")).toBe("job-cet4-news");
    expect(readActiveDialogueJob("cet4", storage, "passage")).toBeNull();

    expect(readLastListeningKind("cet4", storage)).toBe("dialogue");
    writeLastListeningKind("cet4", "news", storage);
    expect(readLastListeningKind("cet4", storage)).toBe("news");
    // Ignores invalid kind for exam (ielts does not have news)
    writeLastListeningKind("ielts", "news", storage);
    expect(readLastListeningKind("ielts", storage)).toBe("dialogue");
    writeLastListeningKind("ielts", "passage", storage);
    expect(readLastListeningKind("ielts", storage)).toBe("passage");
  });
});
