import { describe, expect, it } from "vitest";
import type { KeyValueStorage } from "../storage";
import { dialoguePartLabel } from "../../copy";
import { listeningKindEnabled, listeningKindsForExam } from "./kinds";
import { parseDialogueJob, parseDialogueJobList, parseDialoguePart } from "./parse";
import { readActiveDialogueJob, readDialoguePart, writeActiveDialogueJob, writeDialoguePart } from "./progress";
import { buildDialogueSection, sentenceFromMasked } from "./sentence";
import type { DialoguePartPayload } from "./types";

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
  it("offers the exam's listening types and only enables dialogue", () => {
    expect(listeningKindsForExam("ielts")).toEqual(["dialogue", "passage"]);
    expect(listeningKindsForExam("cet4")).toEqual(["news", "dialogue", "passage"]);
    expect(listeningKindsForExam("cet6")).toEqual(["dialogue", "passage", "lecture"]);
    expect(listeningKindEnabled("dialogue")).toBe(true);
    expect(listeningKindEnabled("news")).toBe(false);
    expect(listeningKindEnabled("passage")).toBe(false);
    expect(listeningKindEnabled("lecture")).toBe(false);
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
});
