import { mkdtempSync, mkdirSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { loadConfig } from "./config.ts";
import {
  approveDailyEdition,
  getAdminDailyEditionDetail,
  listAdminDailyEditions,
} from "./dailyAdmin.ts";
import { openDb } from "./db.ts";
import { handleFeishuCardAction } from "./notify/feishuApp.ts";
import {
  buildDailyAiReviewCard,
  buildDailyApprovalCard,
  buildDailyExamQuizMessages,
} from "./notify/feishuDaily.ts";

const tempDirs: string[] = [];

function makeTempDir(): string {
  const dir = mkdtempSync(join(tmpdir(), "dicta-daily-admin-"));
  tempDirs.push(dir);
  return dir;
}

function seedDay(root: string, day: string, opts: { missingLast?: boolean } = {}) {
  const exams = ["cet4", "cet6", "ielts"] as const;
  const topics = ["campus", "tech", "culture", "nature"] as const;
  const slots: Array<[typeof exams[number], typeof topics[number]]> = [];
  for (const exam of exams) {
    for (const topic of topics) {
      slots.push([exam, topic]);
    }
  }
  const count = opts.missingLast ? slots.length - 1 : slots.length;
  for (let i = 0; i < count; i++) {
    const [exam, topic] = slots[i];
    const slotDir = join(root, day, `${exam}-${topic}`);
    mkdirSync(slotDir, { recursive: true });
    writeFileSync(
      join(slotDir, "material.json"),
      JSON.stringify({
        day,
        exam,
        topic,
        title: `Title ${exam} ${topic}`,
        summary: `Summary ${topic}`,
        difficulty: "B1",
        durationSec: 145,
        status: "draft",
      }),
    );
    writeFileSync(
      join(slotDir, "section.json"),
      JSON.stringify({
        sentences: [{ index: 0, text: "Sample sentence.", start: 0, end: 3.5 }],
      }),
    );
    writeFileSync(
      join(slotDir, "questions.json"),
      JSON.stringify([
        {
          stem: "What is mentioned?",
          options: exam === "ielts" ? ["Opt A", "Opt B", "Opt C"] : ["Opt A", "Opt B", "Opt C", "Opt D"],
          answer: 1,
          evidenceIndex: 0,
          phrase: "Sample",
          explanation: "Matches sentence 1.",
        },
      ]),
    );
    writeFileSync(join(slotDir, "audio.mp3"), Buffer.from("ID3dummy"));
  }
}

afterEach(() => {
  while (tempDirs.length) {
    rmSync(tempDirs.pop()!, { recursive: true, force: true });
  }
});

describe("dailyAdmin & feishuDaily", () => {
  it("lists editions, returns detail, and approves a complete 12-slot day", () => {
    const dir = makeTempDir();
    seedDay(dir, "2026-12-25");

    const listed = listAdminDailyEditions(dir);
    expect(listed.editions).toHaveLength(1);
    expect(listed.editions[0].completedSlots).toBe(12);
    expect(listed.editions[0].approved).toBe(false);

    const detail = getAdminDailyEditionDetail(dir, "2026-12-25");
    expect(detail.items).toHaveLength(12);

    const approval = approveDailyEdition(dir, "2026-12-25", {
      approvedBy: "human",
      operator: "ou_admin",
      now: Date.parse("2026-12-24T12:00:00Z"),
    });
    expect(approval.approved).toBe(true);
    expect(approval.alreadyApproved).toBe(false);
    expect(approval.approvedCount).toBe(12);

    const again = approveDailyEdition(dir, "2026-12-25", { approvedBy: "deepseek" });
    expect(again.alreadyApproved).toBe(true);
    expect(again.approval.approvedBy).toBe("human");

    const card = buildDailyApprovalCard(getAdminDailyEditionDetail(dir, "2026-12-25"), {
      adminPublicUrl: "http://106.15.130.170/#/admin",
      interactive: false,
    });
    expect(card.header.template).toBe("green");

    const quizMessages = buildDailyExamQuizMessages(detail);
    expect(quizMessages).toHaveLength(3);
    expect(quizMessages[0].text).toContain("Q1. What is mentioned?  [答案: B]");
  });

  it("rejects approval when fewer than 12 slots are ready", () => {
    const dir = makeTempDir();
    seedDay(dir, "2026-12-26", { missingLast: true });
    expect(() => approveDailyEdition(dir, "2026-12-26", { approvedBy: "human" })).toThrow(/尚未生成完整的 12 篇/);
  });

  it("handles Feishu daily_approve card action with admin guard", () => {
    const dir = makeTempDir();
    seedDay(dir, "2026-12-27");
    const db = openDb(":memory:");
    const config = loadConfig({
      DAILY_CONTENT_DIR: dir,
      FEISHU_ADMIN_OPEN_IDS: "ou_admin",
      ADMIN_PUBLIC_URL: "http://106.15.130.170/#/admin",
    });

    const denied = handleFeishuCardAction(db, config, {
      operator: { open_id: "ou_stranger" },
      action: { value: { action: "daily_approve", day: "2026-12-27" } },
    } as never);
    expect(denied.toast.type).toBe("warning");

    const ok = handleFeishuCardAction(db, config, {
      operator: { open_id: "ou_admin" },
      action: { value: { action: "daily_approve", day: "2026-12-27" } },
    } as never);
    expect(ok.toast.type).toBe("success");
    expect(ok.card?.data).toBeTruthy();

    const aiCard = buildDailyAiReviewCard(
      {
        day: "2026-12-27",
        reviewedAt: "2026-12-26T15:30:00Z",
        model: "deepseek-flash",
        overallVerdict: "fail",
        autoApproved: false,
        summary: "发现 1 篇答案与原文不一致",
        items: [
          {
            exam: "cet4",
            topic: "campus",
            title: "Sample",
            verdict: "fail",
            issues: ["Q2 答案与原文矛盾"],
            note: "",
          },
        ],
      },
      { adminPublicUrl: "http://106.15.130.170/#/admin" },
    );
    expect(aiCard.header.template).toBe("red");
    db.close();
  });
});
