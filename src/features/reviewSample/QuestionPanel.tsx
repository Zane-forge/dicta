import { useState } from "react";
import { Button } from "../../components/Button";
import { GlassTabs } from "../../components/GlassTabs";
import { ScrollArea } from "../../components/ScrollArea";
import { reviewCopy as t } from "../../copy";
import { lesson, segment, type Question } from "./model";
import type { Player } from "./useReviewPlayer";
import { Clip, Locate, Spark } from "./Controls";
import s from "./Review.module.css";

export function QuestionPanel({q, change, bilingual, picked, choose, player, jump, ask}: {
  q: Question; change: (n: number) => void; bilingual: boolean; picked: string;
  choose: (k: string) => void; player: Player; jump: (index: number) => void; ask: () => void;
}) {
  const [expanded, setExpanded] = useState(false);
  const good = q.options.find(o => o.key === q.answer)!;
  const other = q.options.filter(o => o !== good && o.key !== picked);
  const main = [good, ...q.options.filter(o => o.key === picked && o !== good)];
  function reason(o: typeof good) {
    return <div key={o.key} className={s.reason}>
      <h3 className={o === good ? s.correct : s.wrong}>
        {o === good ? t.why : t.whyNot} {o.key}
        <span>{o.tag}</span>
        <Locate onClick={() => jump(o.refs[0])}/>
      </h3>
      <p>{o.reason}</p>
    </div>;
  }
  return <>
    <header className={s.head}><h2>{t.byQuestion}</h2>
      <GlassTabs size="sm" label={t.byQuestion} value={String(q.number)}
        options={lesson.questions.map(item => ({value:String(item.number),label:t.question(item.number)}))}
        onChange={v => change(Number(v))}/>
    </header>
    <ScrollArea className={s.scroll} resetKey={q.number}>
      <div className={s.question}>
        <h1 lang="en">{q.prompt}</h1>
        {bilingual && <p className={s.translation}>{q.promptZh}</p>}
        <div className={s.row}>
          <Clip player={player} label={t.prompt} id="prompt" clip={{begin:q.spoken[0],end:q.spoken[1]}}/>
          <small title={t.sample}>{t.demo}　{picked}</small>
        </div>
        <div className={s.choices} role="group" aria-label={t.sample}>
          {q.options.map(o => {
            const correct = o === good;
            const selected = o.key === picked;
            return <button key={o.key} className={correct ? s.correct : selected ? s.wrong : ""}
              aria-pressed={selected} onClick={() => { choose(o.key); setExpanded(false); }}>
              <b>{o.key}</b>
              <span lang="en">{o.text}{bilingual && <small lang="zh-CN">{o.zh}</small>}</span>
              {correct ? <strong>✓ {t.answer}</strong> : selected && <strong>× {t.selected}</strong>}
            </button>;
          })}
        </div>
        <p className={s.hint}><b>{t.hint}</b>{q.listen}</p>
        {main.map(reason)}
        <details className={s.extra} open={expanded} onToggle={e=>setExpanded(e.currentTarget.open)}>
          <summary>{t.other}　{other.map(o => o.key).join(" / ")}</summary>
          {other.map(reason)}
        </details>
        <details className={s.extra}>
          <summary>{t.reasoning}</summary>
          <p>{q.strategy}</p>
          {q.pairs.map(pair => <div className={s.pair} key={pair.phrase}>
            <b>{pair.phrase} → {pair.equivalent}</b>
            <p>{pair.note} <Locate onClick={() => jump(pair.index)} label={t.position}/></p>
          </div>)}
        </details>
      </div>
    </ScrollArea>
    <footer className={s.foot}>
      <Clip player={player} id="answer" label={t.answerPlay} className={s.solid}
        clip={{begin:q.clip[0],end:q.clip[1]}}/>
      <Clip player={player} id="compare" label={t.compare} clip={q.number===1 ? segment(2,3) : segment(7,8)}/>
      <Button size="compact" plain className={s.link} icon={<Spark/>} onClick={ask}>{t.ask}</Button>
    </footer>
  </>;
}
