import { useState } from "react";
import { Button } from "../../components/Button";
import { GlassPopover } from "../../components/GlassPopover";
import { GlassTabs } from "../../components/GlassTabs";
import { BRAND_LOGO_SRC } from "../../config";
import { copy, reviewCopy as t } from "../../copy";
import { paperAudioUrl } from "../../lib/papers/content";
import { Spark } from "./Controls";
import { lesson, type Reference } from "./model";
import { QuestionPanel } from "./QuestionPanel";
import { StudyPanel, type Panel } from "./StudyPanel";
import { Transcript } from "./Transcript";
import { useReviewPlayer } from "./useReviewPlayer";
import s from "./Review.module.css";

export default function ReviewSample({audioSrc = paperAudioUrl(lesson.audio), logo = BRAND_LOGO_SRC}: {
  audioSrc?: string; logo?: string;
}) {
  const [number, setNumber] = useState(1);
  const [picks, setPicks] = useState(["B","C"]);
  const [language, setLanguage] = useState("en");
  const [panel, setPanel] = useState<Panel | null>(null);
  const [mobile, setMobile] = useState("question");
  const [target, setTarget] = useState<Reference | null>(null);
  const player = useReviewPlayer(audioSrc);
  const q = lesson.questions[number-1];
  const bilingual = language==="both";
  function change(n: number) {
    if (n===number) return;
    player.stop();
    player.setFollow(true);
    setNumber(n);
    if (panel) setPanel("topics");
    setTarget({index:lesson.questions[n-1].evidence[0]});
  }
  function jump(index: number) {
    if (matchMedia("(max-width: 1150px)").matches) setPanel(null);
    setMobile("text");
    setTarget({index});
  }
  return <main className={s.shell}>
    <header className={s.top}>
      <div className={s.brand}><img alt="" src={logo}/>{copy.brandName}</div>
      <div className={s.edition}><strong>{lesson.edition}</strong><small>{lesson.sectionName}</small></div>
      <div className={s.language}><GlassTabs label={t.language} size="sm" value={language} onChange={v=>{
          setLanguage(v);
          setTarget({index:player.current ?? q.evidence[0]});
        }}
        options={[{value:"en",label:t.en},{value:"both",label:t.both}]}/></div>
      <Button plain size="compact" className={s.solid} icon={<Spark/>}
        aria-pressed={!!panel} onClick={()=>setPanel(panel ? null : "topics")}>Copilot</Button>
    </header>
    <div className={s.mobile}>
      <GlassTabs size="sm" fullWidth value={mobile} onChange={v=>{
        setMobile(v);
        if (v==="text") setTarget({index:player.current ?? q.evidence[0]});
      }} label={t.panels}
        options={[{value:"question",label:t.byQuestion},{value:"text",label:t.article}]}/>
    </div>
    <div className={s.workspace} data-panel={!!panel}>
      <section data-hidden={mobile!=="question"}>
        <GlassPopover padding="none" fill>
          <QuestionPanel key={number} q={q} change={change} picked={picks[number-1]}
            choose={k=>setPicks(picks.map((v,i)=>i===number-1?k:v))} bilingual={bilingual} jump={jump}
            ask={()=>setPanel("topics")} player={player}/>
        </GlassPopover>
      </section>
      <section data-hidden={mobile!=="text"}>
        <GlassPopover padding="none" fill>
          <Transcript q={q} bilingual={bilingual} player={player} jump={jump} target={target}
            explain={setPanel} overview={()=>setPanel("overview")}/>
        </GlassPopover>
      </section>
      {panel && <>
        <button aria-label={t.close} className={s.backdrop} onClick={()=>setPanel(null)}/>
        <aside className={s.aside}>
          <GlassPopover padding="none" fill>
            <StudyPanel key={number+JSON.stringify(panel)} mode={panel} q={q} open={setPanel} close={()=>setPanel(null)}
              jump={jump} player={player}/>
          </GlassPopover>
        </aside>
      </>}
    </div>
  </main>;
}
