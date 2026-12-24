import type { DatabaseSync } from "node:sqlite";
import { immediate } from "../db.ts";
import { validateDialoguePart } from "./validator.ts";
import { price, type Model } from "./pricing.ts";
import {
  isSingleSpeakerKind,
  type ExamId,
  type ListeningKind,
  type RawPartDraft,
  type ValidationResult,
  type WrongWordCandidate,
} from "./types.ts";

type Stage="plan"|"write"|"review"|"rewrite"|"translate";
interface ClientOptions {apiKey:string;enableThinking?:boolean;fetchImpl?:typeof fetch}
export interface GenerateSetParams extends ClientOptions {
  exam:ExamId; kind?:ListeningKind; words:readonly WrongWordCandidate[];
  reservation?:{db:DatabaseSync;jobId:string;expectedVersion:number};
  planModel?:Model;writeModel?:Model;reviewModel?:Model;rewriteModel?:Model;
}
export interface Metric {stage:Stage;model:Model;ms:number;input:number;cached:number;output:number;peakCny:number;idleCny:number}
export interface DialoguePlanGroup {scene:string;targets:{answer:string;sense:string;usageNote:string}[]}
type Group=DialoguePlanGroup;
interface Issue {type:"sense"|"pronoun"|"logic"|"cue"|"register";target:string|null;detail:string;suggestion:string}
interface Attempt {trigger:"hard_check"|"semantic_review";issues:unknown[];before:RawPartDraft;after?:RawPartDraft;metric?:Metric}
export interface GeneratedPartResult {
  group:Group;initialDraft?:RawPartDraft;finalDraft?:RawPartDraft;validation?:ValidationResult;
  reviews:{pass:boolean;issues:Issue[]}[];rewrites:Attempt[];metrics:Metric[];passed:boolean;failureReason?:string;
}
type Part=GeneratedPartResult;
export interface GeneratedSetResult {status:"completed"|"partial"|"failed";plan:Group[];parts:Part[];metrics:Metric[];durationMs:number;planErrors:string[]}
const flash="deepseek-flash";
const styles:Record<ExamId,Partial<Record<ListeningKind,string>>>={
  ielts:{
    dialogue:"IELTS Listening Part 1 (everyday practical booking, enquiry, or arrangement; write full, informative spoken turns of 15–17 words each rather than terse one-liners)",
    passage:"IELTS Listening Part 2/4 short spoken monologue (clear, informative everyday briefing, facility overview, or accessible science/culture talk by a single speaker)",
  },
  cet4:{
    news:"CET-4 Listening Section A short radio news report (objective broadcast anchor: concise lead summarizing who/what/where, key factual background and numbers, official or witness response, and brief outlook)",
    dialogue:"CET-4 Listening Section B (concrete everyday campus, travel, or workplace conversation explaining reasons, details, and next steps)",
    passage:"CET-4 Listening Section C short spoken passage (engaging narrative, everyday observation, or practical social topic narrated smoothly by a single speaker with clear cause-and-effect)",
  },
  cet6:{
    dialogue:"CET-6 Listening Section A (two speakers weighing differing options or viewpoints with reasons, trade-offs, and a clear conclusion)",
    passage:"CET-6 Listening Section B spoken passage (well-structured analytical commentary, study finding, or social phenomenon explained logically by a single speaker with evidence and clear transitions)",
    lecture:"CET-6 Listening Section C university mini-lecture (clear academic lecturer using natural signposting like 'Today we will examine...' or 'Notice that...' to explain one focused concept with concrete examples and a clear takeaway)",
  },
};
function styleFor(exam:ExamId,kind:ListeningKind="dialogue"):string {
  return styles[exam][kind] ?? styles[exam].dialogue!;
}
const temps:Record<Stage,number>={plan:0.2,write:0.55,review:0.15,rewrite:0.4,translate:0.2};
async function call(options:ClientOptions,metrics:Metric[],stage:Stage,model:Model,prompt:string,data:unknown,forceThinking?:boolean) {
  const start=performance.now();
  const metric={stage,model,ms:0,input:0,cached:0,output:0,peakCny:0,idleCny:0};
  const useThinking=forceThinking ?? Boolean(options.enableThinking);
  const reqBody:Record<string,unknown>={
    model,
    thinking:{type:useThinking?"enabled":"disabled"},
    response_format:{type:"json_object"},
    messages:[{role:"system",content:prompt+" Return JSON only."},{role:"user",content:JSON.stringify(data)}]
  };
  if (!useThinking) reqBody.temperature=temps[stage];
  else reqBody.max_tokens=8192;
  try {
    const response=await (options.fetchImpl ?? fetch)("https://api.deepseek.com/chat/completions",{
      method:"POST",headers:{Authorization:"Bearer "+options.apiKey,"Content-Type":"application/json"},
      signal:AbortSignal.timeout(180000),
      body:JSON.stringify(reqBody)
    });
    if (!response.ok) throw new Error(stage+" HTTP "+response.status);
    const body=await response.json();
    metric.input=body.usage?.prompt_tokens ?? 0;
    metric.cached=body.usage?.prompt_cache_hit_tokens ?? 0;
    metric.output=body.usage?.completion_tokens ?? 0;
    Object.assign(metric,price(model,metric.input,metric.cached,metric.output));
    return JSON.parse(body.choices[0].message.content);
  } finally {metric.ms=performance.now()-start;metrics.push(metric);}
}
const nonempty=(v:unknown):v is string=>typeof v==="string" && !!v.trim();
const planPrompt='Group related targets into 4,3,3. Separate nested phrases when possible. Give each group a concrete everyday conflict and resolution goal that naturally fits EVERY target in that group using its exact source sense. For each exact answer specify its source sense and part of speech and a usageNote identifying any pronoun referent in the new scene. Schema {"groups":[{"scene":"...","targets":[{"answer":"...","sense":"...","usageNote":"..."}]}]}';
const planPromptMonologue='Group related targets into 4,3,3. Separate nested phrases when possible. Give each group a coherent single-speaker topic and narrative arc matching the specified exam style that naturally fits EVERY target in that group using its exact source sense. For each exact answer specify its source sense and part of speech and a usageNote clarifying how it fits naturally into the report, passage, or lecture. Schema {"groups":[{"scene":"...","targets":[{"answer":"...","sense":"...","usageNote":"..."}]}]}';
const writePrompt='Write a natural spoken English dialogue in the specified exam register. Write 8 alternating A/B turns (A, B, A, B, A, B, A, B; 6–8 turns allowed). Write ONE crisp spoken sentence of 15–17 words per turn (or two very brief sentences totaling ~16 words) so the entire dialogue lands cleanly between 124 and 136 words (STRICT hard bounds: 110–150 words). CRITICAL: Use every assigned target answer verbatim (exact spelling and form, ignoring case) AT LEAST ONCE across the dialogue; repeating an assigned target naturally across turns is completely fine—do not force awkward pronouns just to avoid repetition. Use each target in its exact source sense and part of speech, and make sure personal pronouns inside target phrases (e.g. "my", "you", "him") match the actual speaker and listener. Introduce people or things by name before using pronouns. NEVER copy any clause, proper noun, street name, or place name from originalSentence—invent fresh names and places. Never use placeholders like [1] or ____. Avoid all excluded targets except inside a longer assigned phrase. Title and short note cues must clearly describe each target WITHOUT containing ANY target word or excluded word (e.g. for "four nights", cue "Length of stay", NEVER "Stay for four nights"). Schema {"title":"...","turns":[{"speaker":"A","text":"..."}],"cues":{"exact answer":"short cue"}}.';
const writePromptMonologue='Write a natural single-speaker English listening piece in the specified exam register (news report, spoken passage, or mini-lecture). Put ALL segments under speaker "A" ONLY—NEVER use speaker "B". Write 7 sequential spoken segments (6–8 segments allowed), with ONE clear spoken sentence of 17–20 words per segment so the entire piece lands cleanly between 124 and 140 words (STRICT hard bounds: 110–155 words). CRITICAL: Use every assigned target answer verbatim (exact spelling and form, ignoring case) AT LEAST ONCE across the piece; natural repetition is completely fine. Use each target in its exact source sense and part of speech, with smooth logical transitions and authentic broadcast/narrative/lecture tone rather than a disjointed list of words. Introduce people or things by name before using pronouns. NEVER copy any clause, proper noun, street name, or place name from originalSentence—invent fresh names and places. Never use placeholders like [1] or ____. Avoid all excluded targets except inside a longer assigned phrase. Title and short note cues must clearly describe each target WITHOUT containing ANY target word or excluded word. Schema {"title":"...","turns":[{"speaker":"A","text":"..."}],"cues":{"exact answer":"short cue"}}.';
const rewritePrompt='You are revising an existing two-person English listening dialogue to fix EVERY listed issue while preserving natural spoken flow and exam register. Hard rules: (1) 6–8 alternating A/B turns, STRICTLY 110–150 total English words (target 128–138 words—do NOT overshoot in the opposite direction). Inspect turnWordCounts and wordsTo130: if negative, tighten the longest non-target turns to cut roughly |wordsTo130| words; if positive, expand the shortest non-target turns with natural details to add roughly wordsTo130 words. (2) Every assigned target answer must appear verbatim AT LEAST ONCE (natural repetition is allowed). (3) Keep exact source sense, clear pronoun antecedents (and ensure pronouns inside phrases like "my"/"you" match the speaker/listener), no excluded targets, NEVER reuse proper nouns/streets/clauses from originalSentence, no placeholders, and ensure title and cues contain NO target or excluded words. Return the complete revised JSON matching Schema {"title":"...","turns":[{"speaker":"A","text":"..."}],"cues":{"exact answer":"short cue"}}.';
const rewritePromptMonologue='You are revising an existing single-speaker English listening piece (news report, spoken passage, or mini-lecture) to fix EVERY listed issue while preserving natural spoken flow and authentic exam register. Hard rules: (1) 6–8 segments all with speaker "A" ONLY (NEVER use "B"), STRICTLY 110–155 total English words (target 128–140 words—do NOT overshoot). Inspect turnWordCounts and wordsTo130: if negative, tighten the longest non-target segments; if positive, expand the shortest non-target segments with natural factual or illustrative detail. (2) Every assigned target answer must appear verbatim AT LEAST ONCE (natural repetition is allowed). (3) Keep exact source sense, clear pronoun antecedents, coherent structure, no excluded targets, NEVER reuse proper nouns/streets/clauses from originalSentence, no placeholders, and ensure title and cues contain NO target or excluded words. Return the complete revised JSON matching Schema {"title":"...","turns":[{"speaker":"A","text":"..."}],"cues":{"exact answer":"short cue"}}.';
const reviewPrompt='Check: (1) every assigned target matches its source meaning and part of speech naturally in the scene, (2) pronouns have clear antecedents, (3) dialogue logic, causality, and exam register are coherent, (4) each cue clearly describes its target without revealing any target word, (5) wording is natural rather than forced. IMPORTANT: Assigned targets are ALLOWED to appear multiple times naturally across the dialogue (every occurrence will be blanked), so NEVER fail or complain merely because a target word/phrase appears more than once. Fail ONLY for substantive problems affecting understanding, sense accuracy, or answerability. Schema {"pass":boolean,"issues":[{"type":"sense|pronoun|logic|cue|register","target":string|null,"detail":string,"suggestion":string}]}';
const reviewPromptMonologue='Check: (1) every assigned target matches its source meaning and part of speech naturally in the news report, passage, or lecture, (2) pronouns have clear antecedents, (3) structure, factual flow, and exam register are coherent for a single speaker, (4) each cue clearly describes its target without revealing any target word, (5) wording sounds like authentic spoken English rather than a forced list. IMPORTANT: Assigned targets are ALLOWED to appear multiple times naturally (every occurrence will be blanked), so NEVER fail merely because a target appears more than once. Fail ONLY for substantive problems affecting comprehension, sense accuracy, or answerability. Schema {"pass":boolean,"issues":[{"type":"sense|pronoun|logic|cue|register","target":string|null,"detail":string,"suggestion":string}]}';
export async function generateDialoguePlan(p:ClientOptions & {exam:ExamId;kind?:ListeningKind;words:readonly WrongWordCandidate[];planModel?:Model}):Promise<{plan:DialoguePlanGroup[];metrics:Metric[];planErrors:string[]}> {
  const kind=p.kind ?? "dialogue";
  const style=styleFor(p.exam,kind);
  const prompt=isSingleSpeakerKind(kind) ? planPromptMonologue : planPrompt;
  const answers=new Set(p.words.map(w=>w.answer));
  if (answers.size!==10 || p.words.length!==10) throw new Error("Expected ten distinct targets");
  const metrics:Metric[]=[], planErrors:string[]=[];
  let plan:DialoguePlanGroup[]=[];
  for (let i=0;i<3;i++) try {
    const {groups}=await call(p,metrics,"plan",p.planModel ?? flash,prompt,{style,kind,words:p.words,errors:planErrors});
    if (!Array.isArray(groups) || groups.length!==3 || !groups.every((g:Group,idx)=>nonempty(g?.scene) && Array.isArray(g.targets) &&
      g.targets.length===[4,3,3][idx] && g.targets.every(t=>answers.has(t?.answer)&&nonempty(t.sense)&&nonempty(t.usageNote))) ||
      new Set(groups.flatMap((g:Group)=>g.targets.map(t=>t.answer))).size!==10) throw new Error("Invalid 4/3/3 partition or missing sense, usageNote or scene");
    plan=groups;break;
  } catch(e){planErrors.push(String(e));}
  return {plan,metrics,planErrors};
}

export async function generateDialoguePart(p:ClientOptions & {
  exam:ExamId;kind?:ListeningKind;group:DialoguePlanGroup;allPool:readonly WrongWordCandidate[];
  writeModel?:Model;reviewModel?:Model;rewriteModel?:Model;
}):Promise<GeneratedPartResult> {
  const kind=p.kind ?? "dialogue";
  const singleSpeaker=isSingleSpeakerKind(kind);
  const style=styleFor(p.exam,kind);
  const part:Part={group:p.group,passed:false,rewrites:[],reviews:[],metrics:[]};
  const assigned=p.group.targets.map(t=>p.allPool.find(w=>w.answer===t.answer)!);
  const context={style,kind,scene:p.group.scene,targets:p.group.targets.map((t,i)=>({...assigned[i],...t})),excluded:p.allPool.filter(w=>!assigned.includes(w)).map(w=>w.answer)};
  try {
    let draft:RawPartDraft=await call(p,part.metrics,"write",p.writeModel ?? flash,singleSpeaker ? writePromptMonologue : writePrompt,context);
    part.initialDraft=draft;
    for (;;) {
      part.finalDraft=draft;
      const check=validateDialoguePart({draft,assigned,allPool:p.allPool,kind});
      part.validation=check;
      let issues:unknown[]=check.errors;
      if (check.ok) {
        const rawReview=await call(p,part.metrics,"review",p.reviewModel ?? flash,singleSpeaker ? reviewPromptMonologue : reviewPrompt,{...context,draft});
        const rawIssues=Array.isArray(rawReview?.issues)?rawReview.issues:[];
        const normalizedIssues:Issue[]=rawIssues
          .filter((v:unknown):v is Record<string,unknown>=>Boolean(v && typeof v==="object"))
          .map((v:Record<string,unknown>)=>({
            type:(["sense","pronoun","logic","cue","register"].includes(String(v.type))?String(v.type):"logic") as Issue["type"],
            target:typeof v.target==="string" && v.target.trim()?v.target.trim():null,
            detail:nonempty(v.detail)?v.detail.trim():"Unspecified issue",
            suggestion:nonempty(v.suggestion)?v.suggestion.trim():"Revise for clarity and naturalness",
          }));
        if (typeof rawReview?.pass!=="boolean") throw new Error("Invalid semantic review");
        const review={pass:rawReview.pass && normalizedIssues.length===0,issues:normalizedIssues};
        part.reviews.push(review);
        if (review.pass) {part.passed=true;break;}
        issues=review.issues;
      }
      const trigger=check.ok?"semantic_review":"hard_check";
      if (part.rewrites.length===2) {part.failureReason=trigger;break;}
      const attempt:Attempt={trigger,issues,before:draft};
      part.rewrites.push(attempt);
      try {
        const turnWordCounts=(Array.isArray(draft?.turns)?draft.turns:[]).map((t,idx)=>({
          turn:idx+1,speaker:t?.speaker,words:(String(t?.text ?? "").match(/[A-Za-z0-9]+(?:['’-][A-Za-z0-9]+)*/g) ?? []).length
        }));
        const thinkOnRewrite=p.enableThinking || trigger==="semantic_review" || part.rewrites.length===2;
        draft=await call(p,part.metrics,"rewrite",p.rewriteModel ?? flash,singleSpeaker ? rewritePromptMonologue : rewritePrompt,
        {...context,draft,issues,wordCount:check.wordCount,targetWordCount:132,wordsTo130:132-check.wordCount,turnWordCounts},thinkOnRewrite);
        attempt.after=draft;
      } finally { attempt.metric=part.metrics.at(-1); }
    }
  } catch(e){part.failureReason=String(e);}
  return part;
}

export async function generateDialogueSet(p:GenerateSetParams):Promise<GeneratedSetResult> {
  const start=performance.now();
  const result:GeneratedSetResult={status:"failed",plan:[],parts:[],metrics:[],durationMs:0,planErrors:[]};
  const answers=new Set(p.words.map(w=>w.answer));
  if (answers.size!==10 || p.words.length!==10) throw new Error("Expected ten distinct targets");
  const reservation=p.reservation;
  if (reservation) {
    const {db,jobId,expectedVersion}=reservation;
    immediate(db,()=>{
      const job=db.prepare("SELECT words_json FROM dialogue_jobs WHERE id=? AND exam=? AND status='reserved' AND version=?")
        .get(jobId,p.exam,expectedVersion);
      if (!job) throw new Error("Inactive or stale dialogue reservation");
      const reserved:WrongWordCandidate[]=JSON.parse(String(job.words_json)).words;
      if (reserved.length!==10 || !reserved.every(w=>answers.has(w.answer))) throw new Error("Reservation targets differ from plan input");
      db.prepare("UPDATE dialogue_jobs SET status='generating',updated_at=? WHERE id=?").run(Date.now(),jobId);
    });
  }
  const kind=p.kind ?? "dialogue";
  const planned=await generateDialoguePlan({apiKey:p.apiKey,enableThinking:p.enableThinking,fetchImpl:p.fetchImpl,exam:p.exam,kind,words:p.words,planModel:p.planModel});
  result.plan=planned.plan;
  result.metrics.push(...planned.metrics);
  result.planErrors.push(...planned.planErrors);
  for (const group of result.plan) {
    const part=await generateDialoguePart({
      apiKey:p.apiKey,enableThinking:p.enableThinking,fetchImpl:p.fetchImpl,
      exam:p.exam,kind,group,allPool:p.words,
      writeModel:p.writeModel,reviewModel:p.reviewModel,rewriteModel:p.rewriteModel,
    });
    result.parts.push(part);
    if (reservation) {
      const {db,jobId,expectedVersion}=reservation;
      immediate(db,()=>{
        if (!db.prepare("SELECT 1 FROM dialogue_jobs WHERE id=? AND version=? AND status='generating'").get(jobId,expectedVersion))
          throw new Error("Dialogue reservation changed during generation");
        db.prepare(`INSERT INTO dialogue_parts(job_id,part_no,version,status,targets_json,script_json,attempts_json,metrics_json,failure_reason,retries_used,updated_at)
          VALUES(?,?,?,?,?,?,?,?,?,?,?)`).run(jobId,result.parts.length,expectedVersion,part.passed?"completed":"failed",
            JSON.stringify(group.targets),JSON.stringify({draft:part.finalDraft,validation:part.validation}),
            JSON.stringify({initialDraft:part.initialDraft,rewrites:part.rewrites,reviews:part.reviews}),
            JSON.stringify(part.metrics),part.failureReason ?? null,part.rewrites.length,Date.now());
      });
    }
    result.metrics.push(...part.metrics);
  }
  const count=result.parts.filter(p=>p.passed).length;
  result.status=count===3?"completed":count?"partial":"failed";
  result.durationMs=performance.now()-start;
  return result;
}
export async function translateDialoguePart(p:ClientOptions & {title:string;turns:RawPartDraft["turns"];model?:Model}) {
  const translationMetrics:Metric[]=[];
  let lastErr:unknown;
  const extractStr=(v:unknown)=>typeof v==="string"?v.trim():(v && typeof v==="object" && typeof (v as {text?:unknown}).text==="string"?String((v as {text:string}).text).trim():"");
  for (let attempt=0;attempt<3;attempt++) {
    try {
      const turnMap=Object.fromEntries(p.turns.map((t,i)=>[String(i+1),t.text]));
      const data=await call(p,translationMetrics,"translate",p.model ?? flash,
        `Translate the English title and ALL ${p.turns.length} numbered turns into natural, idiomatic Chinese. Keep the exact same numbered keys "1".."${p.turns.length}" (one Chinese string per turn, never merge or skip any key). Schema {"titleZh":"中文标题","turnsZh":{"1":"...","2":"..."}}`,
        {title:p.title,turns:turnMap});
      const titleZh=extractStr(data?.titleZh ?? data?.title_zh ?? data?.title);
      const rawTurns=data?.turnsZh ?? data?.turns_zh ?? data?.turns;
      let turnsZh:string[]=[];
      if (Array.isArray(rawTurns)) {
        turnsZh=rawTurns.map(extractStr);
      } else if (rawTurns && typeof rawTurns==="object") {
        const rec=rawTurns as Record<string,unknown>;
        const zeroBased=rec["0"]!==undefined && rec[String(p.turns.length)]===undefined;
        turnsZh=p.turns.map((_,i)=>extractStr(rec[String(zeroBased?i:i+1)]));
      }
      if (!nonempty(titleZh)||turnsZh.length!==p.turns.length||!turnsZh.every(nonempty)) {
        throw new Error(`Invalid translation (title=${Boolean(titleZh)}, got=${turnsZh.filter(Boolean).length}/${p.turns.length})`);
      }
      return {titleZh,turnsZh,translationMetrics};
    } catch (error) {
      lastErr=error;
    }
  }
  throw Object.assign(new Error(String(lastErr)), {translationMetrics});
}
