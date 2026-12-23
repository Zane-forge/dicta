import { useState } from "react";
import { Button } from "../../components/Button";
import { ScrollArea } from "../../components/ScrollArea";
import { reviewCopy as t } from "../../copy";
import { CloseIcon } from "../home/icons";
import { formatClock } from "../papers/usePaperAudio";
import { Clip, Locate, Spark } from "./Controls";
import { lesson, searchLesson, segment, type Question, type Reference } from "./model";
import type { Player } from "./useReviewPlayer";
import s from "./Review.module.css";

export type Panel = "overview" | "topics" | Reference;
type QA = Question["guidedQA"][number];

export function StudyPanel({q, mode, open, close, player, jump}: {
  q: Question; mode: Panel; open: (panel: Panel) => void; close: () => void; player: Player;
  jump: (i: number) => void;
}) {
  const [query, setQuery] = useState("");
  const [topic, setTopic] = useState(0);
  const ref = typeof mode === "object" ? mode : null;
  const results = query.trim() ? searchLesson(query) : null;
  const line = ref && lesson.sentences[ref.index];
  function show(panel: Panel) { setQuery(""); open(panel); }
  function controls(i: number) {
    return <div className={s.references} key={i}>
      <Clip player={player} id={"ref"+i} clip={segment(i)}
        label={t.replay+" "+formatClock(Math.round(lesson.sentences[i].start))}/>
      <Locate onClick={()=>jump(i)} label={t.position}/>
    </div>;
  }
  function answer(qa: QA) {
    return <div className={s.answer}><p>{qa.answer}</p>{qa.refs.map(controls)}</div>;
  }
  return <>
    <header className={s.head}><h2><Spark/> Copilot</h2>
      <small>{t.offline}</small>
      <Button plain className={s.soft} size="compact" aria-label={t.close} onClick={close}><CloseIcon/></Button>
    </header>
    <ScrollArea className={s.scroll} resetKey={query+JSON.stringify(mode)}>
      <div className={s.study}>
        {results ? <>
          {!results.questions.length && !results.sentences.length && <p>{t.nothing}</p>}
          {results.questions.map(qa=><details key={qa.question} className={s.extra}>
            <summary>{t.question(qa.number)}　{qa.question}</summary>{answer(qa)}
          </details>)}
          {results.sentences.map(l=><button className={s.result} key={l.index} onClick={()=>show({index:l.index})}>
            <b>{l.phrase}　{l.meaning}</b><span>{l.text}</span>
          </button>)}
        </> : mode==="overview" ? <>
          <h2>{lesson.titleZh}</h2><small>{lesson.titleEn}</small>
          <h3>{t.overview}</h3><p>{lesson.summary}</p>
          <h3>{t.summary}</h3>
          {lesson.structure.map(item=><div key={item.label} className={s.pair}>
            <Clip player={player} id={"part"+item.start} clip={segment(item.start,item.end)} label={item.label}/>
            <p>{item.detail}</p></div>)}
          <h3>{t.hard}</h3><p>{lesson.difficulty}</p>
          <h3>{t.words}</h3>
          {lesson.sentences.map(l=><button key={l.index} className={s.result} onClick={()=>show({index:l.index})}>
            <b>{l.phrase}</b><span>{l.meaning}</span></button>)}
        </> : line && ref ? <>
          <div className={s.citation}><small>{t.sentence(line.index+1)}　{ref.text?t.quoted:t.note}</small>
            <p lang="en">{ref.text || line.text}</p></div>
          {ref.text && <p lang="en">{line.text}</p>}
          <p>{line.zh}</p>{controls(line.index)}
          {q.marks.filter(m=>m.index===line.index).map(m=><div className={s.pair} key={m.quote}>
            <b>{m.quote}</b><p>{m.reason}</p></div>)}
          <h3>{t.words}</h3><p><b>{line.phrase}</b>　{line.meaning}</p>
          <h3>{t.analysis}</h3><p>{line.grammar}</p>
          <h3>{t.listen}</h3><p>{line.listening}</p>
        </> : <>
          <div className={s.citation}><small>{t.question(q.number)}　{t.link}</small>
            <p lang="en">{lesson.sentences[q.evidence[0]].text}</p></div>
          <h3>{t.topics}</h3>
          {q.guidedQA.map((qa,i)=><div key={qa.question}>
            <button className={s.prompt} aria-expanded={topic===i} onClick={()=>setTopic(topic===i?-1:i)}>
              {qa.question}<span>{topic===i?"−":"+"}</span>
            </button>
            {topic===i && answer(qa)}
          </div>)}
        </>}
      </div>
    </ScrollArea>
    <div className={s.search}>
      {(mode!=="topics" || results) && <Button size="compact" plain className={s.link} onClick={()=>show("topics")}>← {t.back}</Button>}
      <input type="search" value={query} onChange={e=>setQuery(e.target.value)} aria-label={t.search} placeholder={t.search}/>
    </div>
  </>;
}
