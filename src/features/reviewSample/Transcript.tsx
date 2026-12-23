import { useEffect, useState, useRef } from "react";
import { Button } from "../../components/Button";
import { ScrollArea } from "../../components/ScrollArea";
import { GlassDropdownMenu } from "../../components/GlassDropdownMenu";
import { PLAYBACK_RATES } from "../../config";
import { reviewCopy as t } from "../../copy";
import { formatClock } from "../papers/usePaperAudio";
import { PlayIcon } from "../home/icons";
import { PauseIcon } from "../practice/icons";
import { Clip, Locate, Spark } from "./Controls";
import { annotate, lesson, segment, type Question, type Reference } from "./model";
import type { Player } from "./useReviewPlayer";
import s from "./Review.module.css";

export function Transcript({q, bilingual, player, explain, jump, target, overview}: {
  q: Question; bilingual: boolean; player: Player; explain: (ref: Reference) => void;
  jump: (i:number) => void; target: Reference | null; overview: () => void;
}) {
  const [selection, setSelection] = useState<Reference | null>(null);
  const body = useRef<HTMLDivElement>(null);
  useEffect(() => {
    function readSelection() {
      const range = window.getSelection();
      const text = range?.toString().trim();
      const container = range?.anchorNode?.parentElement?.closest<HTMLElement>("[data-sentence]");
      if (!container || !body.current?.contains(container) || !text ||
        !container.contains(range?.focusNode ?? null)) return setSelection(null);
      setSelection({index: Number(container.dataset.sentence), text});
    }
    document.addEventListener("selectionchange", readSelection);
    return () => document.removeEventListener("selectionchange", readSelection);
  }, []);
  useEffect(() => {
    if (!target) return;
    const node = body.current?.children[target.index];
    node?.scrollIntoView({block:"center"});
    if (!matchMedia("(prefers-reduced-motion: reduce)").matches)
      node?.animate([{boxShadow:"inset 0 0 0 2px var(--study-link)"}, {boxShadow:"none"}], {duration:1200});
  }, [target]);
  useEffect(() => {
    if (player.follow && player.current !== undefined) {
      body.current?.children[player.current]?.scrollIntoView({block:"nearest"});
    }
  }, [player.current, player.follow]);

  return <>
    <header className={s.head}>
      <h2>{t.article} <small>{t.count(lesson.sentences.length)}</small></h2>
      <div className={s.legend}><small>{t.hit}</small><small>{t.trap}</small></div>
      <Button plain size="compact" className={s.soft} onClick={overview}>{t.reading}</Button>
      <Locate label={t.hit} onClick={()=>jump(q.evidence[0])}/>
    </header>
    <ScrollArea className={s.scroll}>
      <div className={s.article} ref={body} onWheel={()=>{if(player.active) player.setFollow(false);}}
        onTouchMove={()=>{if(player.active) player.setFollow(false);}}>
        {lesson.sentences.map(line => {
          const i = line.index;
          const marks = q.marks.filter(m => m.index === i);
          const hit = q.evidence.includes(i);
          const trap = marks.some(m => m.role === "trap");
          const turn = marks.some(m => m.role === "turn");
          return <article key={i} className={s.sentence} data-hit={hit} data-live={i===player.current}>
            <div className={s.time}>
              <Clip player={player} id={"line"+i} clip={segment(i)} label={formatClock(Math.round(line.start))}
                aria={t.sentencePlay+" "+(i+1)} className={s.stamp}/>
              {hit ? <strong>{t.hit}</strong> : trap ? <strong className={s.wrong}>{t.trap}</strong> :
                turn && <strong className={s.correct}>{t.turn}</strong>}
            </div>
            <div>
              <p data-sentence={i} lang="en">{annotate(line.text,marks).map(({text,mark},k) =>
                mark ? <span key={k} data-role={mark.role} title={mark.reason}>{text}</span> : text)}</p>
              {bilingual && <p className={s.translation}>{line.zh}</p>}
            </div>
            <div className={s.detail}>
              <Button plain size="compact" aria-label={t.sentence(i+1)+t.explain} className={s.stamp}
                onClick={()=>explain({index:i})}><Spark/></Button>
            </div>
            {selection?.index === i && <div className={s.floating} onMouseDown={e=>e.preventDefault()}>
              <Button size="compact" plain className={s.solid} onClick={()=>{
                explain(selection); window.getSelection()?.removeAllRanges();setSelection(null);
              }}>{t.quote}</Button>
            </div>}
          </article>;
        })}
      </div>
    </ScrollArea>
    <footer className={s.foot}>
      <Button plain className={s.solid} size="compact" icon={player.active ? <PauseIcon/> : <PlayIcon/>}
        onClick={player.toggleFull}>{player.active?t.pause:player.error?t.retry:player.resume?t.resume:t.play}</Button>
      <GlassDropdownMenu align="start" side="top" label={player.rate+"×"} ariaLabel={t.speed}
        value={String(player.rate)} onSelect={v=>player.speed(Number(v))}
        items={PLAYBACK_RATES.map(r=>({label:r+"×", value:String(r),selected:r===player.rate}))}/>
      <input type="range" min={0} max={player.duration} step="0.01" value={player.time}
        aria-label={t.seek} onChange={e=>player.seek(Number(e.target.value))}/>
      <small>{formatClock(player.time)} / {formatClock(Math.ceil(player.duration))}</small>
      {player.error && <small role="alert">{t.audioError}</small>}
      {!player.follow && player.active && <Button plain className={s.soft} size="compact"
        onClick={()=>player.setFollow(true)}>{t.follow}</Button>}
    </footer>
  </>;
}
