import { ApiError } from "../auth/types";
import { requestJson } from "../auth/api";
import type { ExamId } from "../exam";
import type { ListeningKind } from "./kinds";
import { parseCreateDialogue, parseDialogueGrade, parseDialogueJob, parseDialogueJobList, parseDialoguePart } from "./parse";
import type { CreateDialogueResult, DialogueGrade, DialogueJobView, DialoguePartPayload } from "./types";

function badResponse(): never {
  throw new ApiError(0, { code: "BAD_RESPONSE", message: "练习状态暂时读不出来" });
}

export function fetchDialogueJobs(
  exam: ExamId,
  expectedUserId?: string,
  kind?: ListeningKind,
): Promise<DialogueJobView[]> {
  const query = new URLSearchParams({ exam });
  if (kind) query.set("kind", kind);
  return requestJson<unknown>(`/api/ai-dialogues?${query.toString()}`, {
    method: "GET",
    expectedUserId,
  }).then((data) => parseDialogueJobList(data) ?? badResponse());
}

export function createDialogueJob(input: {
  exam: ExamId;
  kind?: ListeningKind;
  requestId: string;
  allowReuse?: boolean;
  expectedUserId?: string;
}): Promise<CreateDialogueResult> {
  return requestJson<unknown>("/api/ai-dialogues", {
    method: "POST",
    body: {
      exam: input.exam,
      kind: input.kind ?? "dialogue",
      requestId: input.requestId,
      allowReuse: input.allowReuse === true,
    },
    expectedUserId: input.expectedUserId,
  }).then((data) => parseCreateDialogue(data) ?? badResponse());
}

export function fetchDialogueJob(jobId: string, expectedUserId?: string): Promise<DialogueJobView> {
  return requestJson<unknown>(`/api/ai-dialogues/${jobId}`, {
    method: "GET",
    expectedUserId,
  }).then((data) => parseDialogueJob(data) ?? badResponse());
}

export function fetchDialoguePart(jobId: string, partNo: number, expectedUserId?: string): Promise<DialoguePartPayload> {
  return requestJson<unknown>(`/api/ai-dialogues/${jobId}/parts/${partNo}`, {
    method: "GET",
    expectedUserId,
  }).then((data) => parseDialoguePart(data) ?? badResponse());
}

export function submitDialogueSentence(input: {
  jobId: string;
  partNo: number;
  sentenceIndex: number;
  inputs: Record<string, string>;
  expectedUserId?: string;
}): Promise<DialogueGrade> {
  return requestJson<unknown>(`/api/ai-dialogues/${input.jobId}/parts/${input.partNo}/sentences/${input.sentenceIndex}`, {
    method: "POST",
    body: { inputs: input.inputs },
    expectedUserId: input.expectedUserId,
  }).then((data) => parseDialogueGrade(data) ?? badResponse());
}

export function retryDialogueJob(jobId: string, expectedUserId?: string): Promise<DialogueJobView> {
  return requestJson<unknown>(`/api/ai-dialogues/${jobId}/retry`, {
    method: "POST",
    body: {},
    expectedUserId,
  }).then((data) => parseDialogueJob(data) ?? badResponse());
}

export function restartDialogueCycle(exam: ExamId, expectedUserId?: string): Promise<void> {
  return requestJson<unknown>("/api/ai-dialogues/cycles", {
    method: "POST",
    body: { exam },
    expectedUserId,
  }).then(() => undefined);
}
