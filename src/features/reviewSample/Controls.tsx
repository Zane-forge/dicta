import { Button } from "../../components/Button";
import { reviewCopy as t } from "../../copy";
import { PlayIcon } from "../home/icons";
import { PauseIcon } from "../practice/icons";
import { type Passage } from "./model";
import type { Player } from "./useReviewPlayer";
import s from "./Review.module.css";

export function Spark() {
  return <svg viewBox="0 0 24 24" aria-hidden fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinejoin="round">
    <path d="M10 4Q10 12 2 13Q10 14 10 22Q11 14 19 13Q11 12 10 4ZM19 2V8M16 5H22" />
  </svg>;
}

export function Locate({ onClick, label = t.locate }: { onClick: () => void; label?: string }) {
  return <Button size="compact" plain className={s.soft} onClick={onClick}
    icon={<svg viewBox="0 0 24 24" aria-hidden fill="none" stroke="currentColor" strokeWidth="1.8">
      <path d="M4 9V4H9M15 4H20V9M20 15V20H15M9 20H4V15"/><circle cx="12" cy="12" r="3"/>
    </svg>}>{label}</Button>;
}

export function Clip({player, id, clip, label, className = s.soft, aria}: {
  player: Player; id: string; clip: Passage; label: string; className?: string; aria?: string;
}) {
  const playing = player.active === id;
  return <Button plain className={className} size="compact" icon={playing ? <PauseIcon /> : <PlayIcon />}
    aria-label={playing ? t.pause : aria ?? label} aria-pressed={playing}
    onClick={() => player.play(id, clip)}>{label}</Button>;
}
