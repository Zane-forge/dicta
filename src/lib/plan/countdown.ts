import { examShortLabel, type ExamId } from "../exam";
import type { ExamCountdownInfo } from "./types";

/**
 * TODO(exam-countdown): 后续根据每年官方公布的考试日期与用户自定义考期动态测算剩余天数：
 * - 四六级（cet4 / cet6）：按考试中心每年 6 月 / 12 月固定考期自动推算下一场；
 * - 雅思（ielts）：读取用户设置的自定义考期，未设置时引导填写或隐藏天数。
 * 当前先返回静态假数据用于首页倒计时展示。
 */
const PLACEHOLDER_DAYS: Record<ExamId, number> = {
  ielts: 68,
  cet4: 92,
  cet6: 92,
};

export function getExamCountdown(exam: ExamId): ExamCountdownInfo {
  return {
    exam,
    examLabel: examShortLabel(exam),
    daysRemaining: PLACEHOLDER_DAYS[exam],
    isPlaceholder: true,
  };
}
