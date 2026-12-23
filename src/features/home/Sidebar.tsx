import type { ReactNode } from "react";
import { useNavigate } from "react-router-dom";
import { Button } from "../../components/Button";
import { useExam } from "../../components/ExamProvider";
import { GlassBadge } from "../../components/GlassBadge";
import { GlassTabs, type GlassTabOption } from "../../components/GlassTabs";
import { useVisualMode } from "../../components/VisualModeProvider";
import { BRAND_LOGO_SRC } from "../../config";
import { copy } from "../../copy";
import type { ExamId } from "../../lib/exam";
import type { VisualMode } from "../../lib/visualMode";
import { AccountEntry } from "../auth/AccountEntry";
import { BookIcon, ChartIcon, HeadphonesIcon, HomeIcon, PaperIcon } from "./icons";
import styles from "./Sidebar.module.css";

const EXAM_OPTIONS: readonly GlassTabOption<ExamId>[] = [
  { value: "cet4", label: copy.examCet4 },
  { value: "cet6", label: copy.examCet6 },
  { value: "ielts", label: copy.examIelts },
];

function richLabel(): ReactNode {
  return (
    <span className={styles.richLabel}>
      {copy.visualModeRich}
      <GlassBadge text={copy.visualModeNew} className={styles.modeBadge} />
    </span>
  );
}

export function Sidebar({ current = "home", navigation, accountEntry }: {
  current?: "home" | "intensive" | "papers" | "notebook" | "stats";
  navigation?: ReactNode;
  accountEntry?: ReactNode;
}) {
  const navigate = useNavigate();
  const { exam, setExam } = useExam();
  const { mode, setMode, glassIntroduced } = useVisualMode();
  const visualModeOptions: readonly GlassTabOption<VisualMode>[] = [
    { value: "minimal", label: copy.visualModeMinimal },
    { value: "rich", label: glassIntroduced ? copy.visualModeRich : richLabel() },
  ];

  return (
    <aside className={styles.sidebar} aria-label={copy.brandName}>
      <div className={styles.brand}>
        <span className={styles.logo} aria-hidden>
          <img
            className={styles.logoImg}
            src={BRAND_LOGO_SRC}
            alt=""
            width={561}
            height={561}
            draggable={false}
          />
        </span>
        <div className={styles.brandText}>
          <span className={styles.brandTitle}>{copy.brandName}</span>
          <span className={styles.brandTagline}>{copy.brandNameEn}</span>
        </div>
      </div>

      <div className={styles.examSwitch}>
        <GlassTabs
          label={copy.examSwitchLabel}
          options={EXAM_OPTIONS}
          value={exam}
          onChange={setExam}
          size="sm"
          fullWidth
        />
      </div>

      <nav className={styles.nav} aria-label={copy.navLabel}>
        {navigation ?? (
          <>
            <Button
              variant="nav"
              selected={current === "home"}
              className={styles.navItem}
              icon={<HomeIcon />}
              iconPosition="start"
              aria-current={current === "home" ? "page" : undefined}
              aria-label={copy.navHome}
              onClick={() => navigate("/")}
            >
              {copy.navHome}
            </Button>
            <Button
              variant="nav"
              selected={current === "intensive"}
              className={styles.navItem}
              icon={<HeadphonesIcon />}
              iconPosition="start"
              aria-current={current === "intensive" ? "page" : undefined}
              aria-label={copy.navIntensive}
              onClick={() => navigate("/intensive")}
            >
              {copy.navIntensive}
            </Button>
            <Button
              variant="nav"
              selected={current === "papers"}
              className={styles.navItem}
              icon={<PaperIcon />}
              iconPosition="start"
              aria-current={current === "papers" ? "page" : undefined}
              aria-label={copy.navPapers}
              onClick={() => navigate("/papers")}
            >
              {copy.navPapers}
            </Button>
            <Button
              variant="nav"
              selected={current === "notebook"}
              className={styles.navItem}
              icon={<BookIcon />}
              iconPosition="start"
              aria-current={current === "notebook" ? "page" : undefined}
              aria-label={copy.navMistakes}
              onClick={() => navigate("/notebook")}
            >
              {copy.navMistakes}
            </Button>
            <Button
              variant="nav"
              selected={current === "stats"}
              className={styles.navItem}
              icon={<ChartIcon />}
              iconPosition="start"
              aria-current={current === "stats" ? "page" : undefined}
              aria-label={copy.navStats}
              onClick={() => navigate("/stats")}
            >
              {copy.navStats}
            </Button>
          </>
        )}
      </nav>

      <div className={styles.footer}>
        {accountEntry ?? <AccountEntry />}
        <GlassTabs
          label={copy.visualModeLabel}
          options={visualModeOptions}
          value={mode}
          onChange={setMode}
          size="sm"
          fullWidth
        />
      </div>
    </aside>
  );
}
