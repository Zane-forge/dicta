import { Button } from "../../components/Button";
import { SweepPage } from "../../components/SweepPage";
import { useVisualMode } from "../../components/VisualModeProvider";
import { copy } from "../../copy";
import { FeedbackToggle } from "./FeedbackToggle";
import { FontToggle } from "./FontToggle";
import { MoonIcon } from "./icons";
import styles from "./AppearanceToggle.module.css";

/** 全站唯一的明暗开关。材质模式保持不动。点击后玻璃波从月亮展开，再揭开另一套明暗。 */
export function AppearanceToggle() {
  const { appearance, setAppearance } = useVisualMode();
  const dark = appearance === "dark";

  return (
    <SweepPage from="center" anticipate change={() => setAppearance(dark ? "light" : "dark")}>
      <Button
        variant="nav"
        className={styles.toggle}
        icon={<MoonIcon />}
        aria-label={dark ? copy.appearanceToLight : copy.appearanceToDark}
        aria-pressed={dark}
      />
    </SweepPage>
  );
}

/** 顶栏右侧统一外观操作组：圆形字体切换 + 明暗切换 + 意见反馈并排复用。 */
export function HeaderAppearanceActions() {
  return (
    <div className={styles.actions}>
      <FontToggle />
      <AppearanceToggle />
      <FeedbackToggle />
    </div>
  );
}
