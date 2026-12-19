import { copy, fillTemplate } from "../../copy";
import type { PointPolicy } from "../../lib/points/rules";
import styles from "./PointsModal.module.css";

interface RuleRow {
  key: string;
  title: string;
  desc: string;
  points: number;
}

function buildRuleRows(policy: PointPolicy): RuleRow[] {
  const rows: RuleRow[] = [];
  if (policy.registerBonus > 0) {
    rows.push({
      key: "register",
      title: copy.pointsRuleRegisterTitle,
      desc: copy.pointsRuleRegisterDesc,
      points: policy.registerBonus,
    });
  }
  if (policy.dailyCheckIn > 0) {
    rows.push({
      key: "daily",
      title: copy.pointsRuleDailyTitle,
      desc: copy.pointsRuleDailyDesc,
      points: policy.dailyCheckIn,
    });
  }
  for (const milestone of policy.milestones) {
    rows.push({
      key: milestone.id,
      title: milestone.label,
      desc: fillTemplate(copy.pointsRuleMilestoneRepeat, { days: milestone.days }),
      points: milestone.points,
    });
  }
  return rows;
}

export function PointsRulesList({ policy }: { policy: PointPolicy }) {
  const rows = buildRuleRows(policy);
  return (
    <div className={styles.list}>
      {rows.map((row) => (
        <div key={row.key} className={styles.row}>
          <div className={styles.rowMain}>
            <span className={styles.rowTitle}>{row.title}</span>
            <span className={styles.rowMeta}>{row.desc}</span>
          </div>
          <span className={styles.deltaPositive}>+{row.points}</span>
        </div>
      ))}
      <p className={styles.footnote}>{copy.pointsRuleFootnote}</p>
    </div>
  );
}
