import {
  isSingleSpeakerKind,
  type Blank,
  type DialogueSentence,
  type ListeningKind,
  type RawPartDraft,
  type ValidationError,
  type ValidationResult,
  type WrongWordCandidate,
} from "./types.ts";
const tokens=(s:string)=>s.match(/[A-Za-z0-9]+(?:['’-][A-Za-z0-9]+)*/g) ?? [];
const normalized=(s:string)=>s.toLowerCase().replace(/[^\p{L}\p{N}\s]/gu,"").replace(/\s+/g," ").trim();
function matches(text:string,answer:string) {
  const escaped=answer.replace(/[.*+?^\x24{}()|[\]\\]/g,"\\$&");
  return [...text.matchAll(new RegExp("(?<![\\w'’-])"+escaped+"(?![\\w'’-])","gi"))];
}
export function validateDialoguePart({draft,assigned,allPool,kind="dialogue"}:{
  draft:RawPartDraft;assigned:readonly WrongWordCandidate[];allPool:readonly WrongWordCandidate[];kind?:ListeningKind;
}):ValidationResult {
  const singleSpeaker=isSingleSpeakerKind(kind);
  const errors:ValidationError[]=[], sentences:string[]=[], blanks:Blank[]=[];
  const sentenceSpans:{item:DialogueSentence;start:number;end:number}[]=[];
  const error=(code:string,message:string,detail="")=>errors.push({code,message,detail});
  const turns=Array.isArray(draft?.turns)?draft.turns:[];
  if (turns.length<6 || turns.length>8) error("turn_count","Use six to eight turns",String(turns.length));
  if (![3,4].includes(assigned.length)) error("group_size","Assign three or four distinct targets");
  let textOffset=0;
  const lines=turns.map((turn,i)=>{
    const expectedSpeaker:("A"|"B")=singleSpeaker ? "A" : (i%2 ? "B" : "A");
    if (turn?.speaker!==expectedSpeaker) {
      error("speaker",singleSpeaker ? "Use single speaker A throughout" : "Alternate A and B",String(i+1));
    }
    const line=typeof turn?.text==="string"?turn.text.trim().replace(/^(?:speaker\s+)?[AB]\s*:\s*/i,""):"";
    const parts=line ? line.split(/(?<=[.!?]["”’']?)\s+(?=["“‘']?[A-Z])/).map(s=>s.trim()).filter(Boolean) : [];
    if (!parts.length || parts.some(s=>!/^["“‘']?[A-Z]/.test(s))) error("sentence","Start every sentence with a capital letter",line);
    let localCursor=0;
    for (const part of parts) {
      const idx=line.indexOf(part,localCursor);
      const start=textOffset+(idx>=0?idx:localCursor);
      const end=start+part.length;
      localCursor=(idx>=0?idx:localCursor)+part.length;
      const item:DialogueSentence={index:sentences.length,speaker:expectedSpeaker,turn:i,text:part,blanks:[]};
      sentences.push(part);
      sentenceSpans.push({item,start,end});
    }
    textOffset+=line.length+1;
    return line;
  });
  const text=lines.join("\n"), wordCount=tokens(text).length;
  const maxWords=singleSpeaker ? 155 : 150;
  if (wordCount<110 || wordCount>maxWords) error("word_count",`Use 110–${maxWords} words`,String(wordCount));
  if (/\[\s*\d+\s*\]|_{2,}/.test(JSON.stringify(draft) ?? "")) error("placeholder","Remove placeholders");
  const title=typeof draft?.title==="string"?draft.title.trim():"";
  if (!title) error("title","Supply a title");
  const cuesByKey=new Map<string,string>();
  for (const [k,v] of Object.entries(draft?.cues ?? {})) {
    if (typeof v==="string" && v.trim()) cuesByKey.set(k.trim().replace(/\s+/g," ").toLowerCase(),v.trim());
  }
  for (const w of [...assigned].sort((a,b)=>b.answer.length-a.answer.length)) {
    const cue=cuesByKey.get(w.wordKey);
    if (!cue) error("cue","Supply a note cue",w.answer);
    const hits=matches(text,w.answer).filter(m=>!blanks.some(b=>m.index<b.charEnd && m.index+w.answer.length>b.charStart));
    if (hits.length<1) {
      error("target_count","Use target at least once independently",`${w.answer} (0)`);
    } else {
      for (const hit of hits) {
        blanks.push({answer:w.answer,charStart:hit.index,charEnd:hit.index+w.answer.length,notePrompt:String(cue ?? "")+" ____"});
      }
    }
  }
  const cueEntries=Object.entries(draft?.cues ?? {}).filter(([,v])=>typeof v==="string");
  for (const w of allPool) {
    if (matches(title,w.answer).length) error("hint_leak","Remove target from title",`title leaked "${w.answer}"`);
    for (const [ck,cv] of cueEntries) {
      if (matches(String(cv),w.answer).length) error("hint_leak","Remove target from cue",`cue["${ck}"]="${cv}" leaked "${w.answer}"`);
    }
    if (!assigned.some(a=>a.wordKey===w.wordKey) && matches(text,w.answer).some(m=>!blanks.some(b=>b.charStart<=m.index && b.charEnd>=m.index+w.answer.length)))
      error("excluded","Remove excluded target",w.answer);
    if (w.originalSentence && tokens(w.originalSentence).length>=6 && (" "+normalized(text)+" ").includes(" "+normalized(w.originalSentence)+" "))
      error("copied","Rephrase the source sentence",w.originalSentence);
  }
  blanks.sort((a,b)=>a.charStart-b.charStart);
  for (const b of blanks) {
    const host=sentenceSpans.find(s=>b.charStart>=s.start && b.charEnd<=s.end);
    if (host) {
      host.item.blanks.push({
        id:`s${host.item.index}-b${host.item.blanks.length+1}`,
        kind:"frequent",
        questionNo:null,
        answer:b.answer,
        accepted:[],
        charStart:b.charStart-host.start,
        charEnd:b.charEnd-host.start,
        notePrompt:b.notePrompt,
      });
    }
  }
  return {ok:!errors.length,errors,wordCount,turnCount:turns.length,text,sentences,sentenceItems:sentenceSpans.map(s=>s.item),blanks};
}
