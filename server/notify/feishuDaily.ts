import type { DailyExamId, DailyMaterialDetailResponse, DailyTopicId } from "../daily.ts";
import type { AdminDailyEditionDetail, DailyAiReviewReport } from "../dailyAdmin.ts";

const plain = (content: string) => ({ tag: "plain_text", content });
const md = (content: string) => ({ tag: "lark_md", content });

const EXAM_LABELS: Record<DailyExamId, string> = {
  cet4: "四级 CET-4",
  cet6: "六级 CET-6",
  ielts: "雅思 IELTS",
};

const TOPIC_LABELS: Record<DailyTopicId, string> = {
  campus: "Campus & Life",
  tech: "Tech & Society",
  culture: "Culture & Humanities",
  nature: "Nature & Health",
};

const OPTION_KEYS = ["A", "B", "C", "D"] as const;

function formatDuration(sec: number): string {
  const whole = Math.max(0, Math.round(sec));
  const m = Math.floor(whole / 60);
  const s = whole % 60;
  return `${String(m).padStart(2, "0")}:${String(s).padStart(2, "0")}`;
}

export function buildDailyAdminUrl(adminPublicUrl: string, day: string): string {
  if (!adminPublicUrl) return "";
  const separator = adminPublicUrl.includes("?") ? "&" : "?";
  return `${adminPublicUrl}${separator}tab=daily-review&day=${encodeURIComponent(day)}`;
}

export function buildDailyApprovalCard(
  edition: AdminDailyEditionDetail,
  options: { adminPublicUrl: string; interactive: boolean },
) {
  const grouped = new Map<DailyExamId, DailyMaterialDetailResponse[]>();
  for (const exam of ["cet4", "cet6", "ielts"] as const) grouped.set(exam, []);
  for (const item of edition.items) {
    grouped.get(item.exam)?.push(item);
  }

  const lines: string[] = [];
  for (const exam of ["cet4", "cet6", "ielts"] as const) {
    const list = grouped.get(exam) ?? [];
    lines.push(`**${EXAM_LABELS[exam]}（${list.length} 篇）**`);
    for (const item of list) {
      lines.push(`• ${TOPIC_LABELS[item.topic]}：${item.title}（${formatDuration(item.durationSec)}）`);
    }
  }

  const elements: object[] = [
    { tag: "div", text: md(lines.join("\n")) },
  ];

  const reviewUrl = buildDailyAdminUrl(options.adminPublicUrl, edition.day);

  let title = `每日精选待审核 · ${edition.day}`;
  let template = "blue";

  if (edition.approved && edition.approval) {
    const byLabel = edition.approval.approvedBy === "deepseek" ? "DeepSeek 自动复核" : "人工";
    title = `每日精选已通过 · ${edition.day}`;
    template = "green";
    elements.push({
      tag: "div",
      text: md(`✅ **已审批通过（${byLabel}）** · 次日将自动上线发布`),
    });
    if (reviewUrl) {
      elements.push({
        tag: "action",
        actions: [{ tag: "button", text: plain("在管理后台查看"), type: "default", url: reviewUrl }],
      });
    }
  } else if (options.interactive) {
    const actions: object[] = [
      {
        tag: "button",
        text: plain("审批通过并发布"),
        type: "primary",
        value: { action: "daily_approve", day: edition.day },
      },
    ];
    if (reviewUrl) {
      actions.push({
        tag: "button",
        text: plain("前往管理后台听录音 / 看详情"),
        type: "default",
        url: reviewUrl,
      });
    }
    elements.push({
      tag: "note",
      elements: [plain("若今晚 23:30 前未人工审批，系统将自动交由 DeepSeek 复核并汇报。")],
    });
    elements.push({ tag: "action", actions });
  }

  return {
    config: { update_multi: true, enable_forward: false },
    header: { title: plain(title), template },
    elements,
  };
}

export function buildDailyExamQuizMessages(edition: AdminDailyEditionDetail): Array<{ exam: DailyExamId; text: string }> {
  const results: Array<{ exam: DailyExamId; text: string }> = [];
  for (const exam of ["cet4", "cet6", "ielts"] as const) {
    const items = edition.items.filter((i) => i.exam === exam);
    if (items.length === 0) continue;
    const lines: string[] = [
      `【${edition.day} 每日精选题目汇总 · ${EXAM_LABELS[exam]}】`,
    ];
    for (const item of items) {
      lines.push("");
      lines.push(`■ ${TOPIC_LABELS[item.topic]}｜${item.title}（${formatDuration(item.durationSec)}）`);
      item.questions.forEach((q, idx) => {
        const answerKey = OPTION_KEYS[q.answer] ?? "A";
        lines.push(`Q${idx + 1}. ${q.stem}  [答案: ${answerKey}]`);
        q.options.forEach((opt, optIdx) => {
          const key = OPTION_KEYS[optIdx] ?? String.fromCharCode(65 + optIdx);
          lines.push(`   ${key}. ${opt}`);
        });
      });
    }
    results.push({ exam, text: lines.join("\n") });
  }
  return results;
}

export function buildDailyAiReviewCard(
  report: DailyAiReviewReport,
  options: { adminPublicUrl: string },
) {
  const passed = report.overallVerdict === "pass";
  const failItems = report.items.filter((i) => i.verdict === "fail");
  const warnItems = report.items.filter((i) => i.verdict === "warn");

  const lines: string[] = [
    `**复核结论**：${passed ? (report.autoApproved ? "全部通过，已自动审批发布" : "全部通过") : `发现 ${failItems.length} 篇严重问题，已拦截发布`}`,
    `**使用模型**：${report.model}`,
  ];
  if (report.summary) {
    lines.push(`**总体说明**：${report.summary}`);
  }
  if (failItems.length > 0) {
    lines.push("\n**❌ 拦截项（需处理）**");
    for (const item of failItems) {
      lines.push(`• [${EXAM_LABELS[item.exam]} · ${TOPIC_LABELS[item.topic]}] ${item.title}：${item.issues.join("；") || item.note}`);
    }
  }
  if (warnItems.length > 0) {
    lines.push("\n**⚠️ 轻微提示（可忽略或酌情优化）**");
    for (const item of warnItems) {
      lines.push(`• [${EXAM_LABELS[item.exam]} · ${TOPIC_LABELS[item.topic]}] ${item.title}：${item.issues.join("；") || item.note}`);
    }
  }

  const elements: object[] = [{ tag: "div", text: md(lines.join("\n")) }];
  const reviewUrl = buildDailyAdminUrl(options.adminPublicUrl, report.day);
  if (reviewUrl) {
    elements.push({
      tag: "action",
      actions: [{ tag: "button", text: plain("打开管理后台查看完整复核"), type: passed ? "default" : "danger", url: reviewUrl }],
    });
  }

  return {
    config: { update_multi: true, enable_forward: false },
    header: {
      title: plain(passed ? `23:30 AI 自动复核通过 · ${report.day}` : `23:30 AI 复核发现问题 · ${report.day}`),
      template: passed ? "green" : "red",
    },
    elements,
  };
}
