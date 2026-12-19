import { afterEach,describe,expect,it,vi } from "vitest";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { Worker } from "node:worker_threads";
import { openDb } from "../db.ts";
import { DatabaseSync } from "node:sqlite";
import { examOfBookId as canonical } from "../../src/lib/exam.ts";
import { runMigrations } from "../migrate.ts";
import { completeDialogueJob,examOfBookId,extractEligibleWrongWords,generateDialogueSet,loadFixturePoolFromDisk,
  releaseDialogueJob,reserveDialogueWords,restartDialogueCycle,translateDialoguePart,validateDialoguePart,
  type RawPartDraft,type WrongWordCandidate } from "./index.ts";
import type { LearningSnapshot } from "../../src/lib/sync/snapshot.ts";
const words=(...answers:string[])=>answers.map(answer=>({answer,wordKey:answer.toLowerCase()}));
const pool=words(...("apple bench candle daisy elbow forest glove hotel inlet jacket kettle lemon mango needle olive pillow quilt river scarf train union valley wheel yacht").split(" "));
let db:DatabaseSync;
afterEach(()=>db?.isOpen && db.close());
function setup() {
  db=new DatabaseSync(":memory:");runMigrations(db);runMigrations(db);
  db.prepare("INSERT INTO users VALUES('u','1','','','','',0,0,0)").run();
  const scope={userId:"u",exam:"ielts" as const,eligibleWords:pool.slice(0,23)};
  const reserve=(requestId:string,eligibleWords=scope.eligibleWords,allowReuse=false)=>reserveDialogueWords(db,{...scope,requestId,eligibleWords,allowReuse,random:()=>0.3});
  function draw(requestId:string,eligibleWords=scope.eligibleWords,allowReuse=false) {
    const r=reserve(requestId,eligibleWords,allowReuse);
    if (!r.ok) throw new Error(r.reason);
    return r;
  }
  const complete=(jobId:string,expectedVersion=1)=>completeDialogueJob(db,{jobId,expectedVersion});
  return {scope,reserve,draw,complete};
}
describe("reservation lifecycle",()=>{
  it("handles zero through ten",()=>{
    const {reserve}=setup();
    for (let n=0;n<10;n++) expect(reserve("x",pool.slice(0,n))).toMatchObject({reason:"too_few_words",needed:10-n});
    expect(reserve("x",pool.slice(0,10))).toMatchObject({ok:true,freshCount:10});
  });
  it("serializes competing draws, uses seven oldest, recognizes new mistakes and restarts explicitly",()=>{
    const {scope,reserve,draw,complete}=setup();
    const a=draw("a"),b=draw("b");
    expect(draw("a",[])).toMatchObject({...a,reusedExisting:true});
    expect(new Set([...a.words,...b.words].map(w=>w.wordKey)).size).toBe(20);
    expect(reserve("c")).toMatchObject({reason:"pending_jobs",freshAvailable:3});
    expect(restartDialogueCycle(db,scope)).toMatchObject({reason:"pending_jobs"});
    expect(complete(a.jobId,9)).toMatchObject({reason:"version_mismatch"});
    expect(complete(a.jobId)).toEqual(complete(a.jobId));complete(b.jobId);
    expect(restartDialogueCycle(db,scope)).toMatchObject({reason:"cycle_incomplete"});
    expect(reserve("c")).toMatchObject({reason:"needs_top_up"});
    const c=draw("c",scope.eligibleWords,true);
    expect(c.words.filter(w=>a.words.some(old=>old.wordKey===w.wordKey))).toHaveLength(7);
    complete(c.jobId);
    expect(reserve("d")).toMatchObject({reason:"cycle_complete"});
    expect(reserve("d",pool)).toMatchObject({reason:"needs_top_up",freshAvailable:1});
    expect(restartDialogueCycle(db,scope)).toEqual({ok:true,cycle:2});
    expect(draw("a")).toMatchObject({cycle:1,reusedExisting:true});
    expect(draw("d")).toMatchObject({cycle:2,freshCount:10});
  });
  it("releases only undelivered targets and rejects late completions",()=>{
    const {draw,complete,reserve}=setup();
    const a=draw("a");
    const kept=a.words.slice(0,4).map(w=>w.wordKey);
    expect(releaseDialogueJob(db,{jobId:a.jobId,deliveredWordKeys:kept}).releasedWords).toHaveLength(6);
    expect(complete(a.jobId)).toMatchObject({reason:"invalid_state"});
    expect(draw("a").jobId).toBe(a.jobId);
    expect(db.prepare("SELECT count(*) AS n FROM dialogue_words WHERE last_used_seq IS NOT NULL").get()?.n).toBe(4);
    const b=draw("b");releaseDialogueJob(db,{jobId:b.jobId});
    expect(reserve("b")).toMatchObject({reason:"released_request"});
    expect(complete(b.jobId)).toMatchObject({reason:"invalid_state"});
  });
});
it("matches frontend exam routing including explicit overrides",()=>{
  for (const id of ["cam20","CET4x","cet6y","unknown",""]) for (const explicit of [undefined,"ielts","cet4","cet6"] as const)
    expect(examOfBookId(id,explicit)).toBe(canonical(id,explicit));
});
it("merges eligible mistakes from both stores by recency and reads actual fixtures",()=>{
  const entry={id:"old",kind:"wrong",bookId:"cam20",answer:"Apple",createdAt:"2025-01-01"};
  const snapshot={notebook:{entries:[entry,...["A","45","x5","a b c d e","", "地图"].map(answer=>({...entry,answer}))]},
    notebookLinks:{words:[{...entry,id:"new",answer:"APPLE",createdAt:"2026-01-01"},{...entry,kind:"saved",answer:"other"},{...entry,bookId:"cet4",answer:"else"}]}} as unknown as LearningSnapshot;
  expect(extractEligibleWrongWords(snapshot,new Map([["new",{originalSentence:"New source."}]]))).toEqual([
    {wordKey:"apple",answer:"APPLE",latestAt:"2026-01-01",sources:["notebook","paper"],originalSentence:"New source."},
    {wordKey:"else",answer:"else",latestAt:"2025-01-01",sources:["paper"],originalSentence:undefined}]);
  for (const exam of ["ielts","cet4","cet6"] as const) expect(loadFixturePoolFromDisk("public/content",exam).length).toBeGreaterThan(10);
});
function draft(targets:WrongWordCandidate[]):RawPartDraft {
  return {title:"An arrangement",cues:Object.fromEntries(targets.map((w,i)=>[w.answer,"Item "+i])),
    turns:Array.from({length:8},(_,i)=>({speaker:i%2?"B":"A",text:"We can discuss this again after the meeting because everyone will be staying here until tomorrow"+(targets[i]?" "+targets[i].answer:"")+"."}))};
}
it("claims independent UTF-16 spans and masks nested excluded words only inside assigned spans",()=>{
  const assigned=words("book a room","room","rooms");
  const d=draft(assigned);
  d.turns[0].text="Speaker A: We 😊 agree. "+d.turns[0].text;
  const validate=()=>validateDialoguePart({draft:d,assigned,allPool:[...assigned,...words("book")]});
  const result=validate();expect(result.errors).toEqual([]);
  for (const b of result.blanks) expect(result.text.slice(b.charStart,b.charEnd)).toBe(b.answer);
  expect(result.text.startsWith("We 😊")).toBe(true);
  d.turns[1].text=d.turns[1].text.replace(" room."," rooms.");
  expect(validate().errors.map(e=>e.code)).toContain("target_count");
  d.turns[2].text+=" A book.";expect(validate().errors.map(e=>e.code)).toContain("excluded");
});
it.each(["turn_count","speaker","word_count","placeholder","title","cue","hint_leak","copied","sentence","group_size"])("detects %s",code=>{
  const assigned:WrongWordCandidate[]=pool.slice(0,4),d=draft(assigned);
  switch(code){
    case "turn_count": d.turns.splice(4);break;
    case "speaker": d.turns[0].speaker="B";break;
    case "word_count": d.turns[0].text+=" Long".repeat(80);break;
    case "placeholder": d.turns[1].text+=" [1]";break;
    case "title": d.title=" ";break;
    case "cue": delete d.cues.apple;break;
    case "hint_leak": d.cues.apple="bench";break;
    case "copied": assigned[0]={...assigned[0],originalSentence:"We can discuss this again after the meeting."};break;
    case "sentence": d.turns[1].text="lowercase.";break;
    case "group_size": assigned.splice(2);break;
  }
  expect(validateDialoguePart({draft:d,assigned,allPool:[...assigned,...pool.slice(4)]}).errors.map(e=>e.code)).toContain(code);
});
it("retries invalid plans, reviews only valid drafts and retains partial success and rewrite history",async()=>{
  const groups=[pool.slice(0,4),pool.slice(4,7),pool.slice(7,10)];
  const plan={groups:groups.map(g=>({scene:"Arrange a meeting",targets:g.map(w=>({...w,sense:"noun",usageNote:"Introduce the object"}))}))};
  const good=groups.map(draft), bad={...good[0],title:""};
  const pass={pass:true,issues:[]},fail={pass:false,issues:[{type:"pronoun",target:null,detail:"Ambiguous",suggestion:"Name him"}]};
  const responses=[{},plan,bad,good[0],fail,good[0],pass,good[1],pass,bad,bad,bad,{titleZh:"安排",turnsZh:Array(8).fill("我们稍后讨论。")}];
  const fetchImpl=vi.fn(async()=>Response.json({usage:{prompt_tokens:20,prompt_cache_hit_tokens:4,completion_tokens:9},choices:[{message:{content:JSON.stringify(responses.shift())}}]}));
  const opts={apiKey:"mock",fetchImpl};
  const {draw}=setup();
  const job=draw("generate",pool.slice(0,10));
  const result=await generateDialogueSet({...opts,words:job.words,exam:"ielts",reservation:{db,jobId:job.jobId,expectedVersion:job.version}});
  const saved=db.prepare("SELECT status,retries_used FROM dialogue_parts WHERE job_id=? ORDER BY part_no").all(job.jobId);
  expect(saved.map(p=>[p.status,p.retries_used])).toEqual([["completed",2],["completed",0],["failed",2]]);
  expect(result.status).toBe("partial");expect(result.planErrors).toHaveLength(1);
  expect(result.parts[0].rewrites.map(a=>a.trigger)).toEqual(["hard_check","semantic_review"]);
  expect(result.parts[0].initialDraft).toEqual(bad);expect(result.parts[0].finalDraft).toEqual(good[0]);
  expect(result.parts[2].rewrites).toHaveLength(2);
  expect(result.metrics.every(m=>m.peakCny>m.idleCny && m.cached===4)).toBe(true);
  expect((await translateDialoguePart({...opts,...good[0]})).translationMetrics[0].stage).toBe("translate");
  expect(responses).toHaveLength(0);
});
it.each([109,110,150,151])("checks exact spoken word count %i",n=>{
  const assigned=words("long-term","client","visit");
  const d=draft(assigned);
  d.turns=Array.from({length:6},(_,i)=>({speaker:i%2?"B":"A",text:"I'd "+(assigned[i]?.answer ?? "agree")+"."}));
  d.turns[0].text+=" Really".repeat(n-12)+".";
  const result=validateDialoguePart({draft:d,assigned,allPool:assigned});
  expect(result.wordCount).toBe(n);expect(result.ok).toBe(n>=110&&n<=150);
});
it("requires an independent short target and rejects longer excluded phrases crossing a blank",()=>{
  const assigned=words("room","seat","window");
  const d=draft(assigned);d.turns[0].text=d.turns[0].text.replace(" room."," book a room.");
  const result=validateDialoguePart({draft:d,assigned,allPool:[...assigned,...words("book a room")]});
  expect(result.errors.map(e=>e.code)).toContain("excluded");
});
it("reserves disjoint batches across independent SQLite writers",async()=>{
  const dir=mkdtempSync(join(tmpdir(),"dialogue-test-")), path=join(dir,"test.sqlite");
  const connection=openDb(path);
  const workers:Worker[]=[];
  try {
    runMigrations(connection);
    connection.prepare("INSERT INTO users VALUES('u','1','','','','',0,0,0)").run();
    const moduleUrl=new URL("./selection.ts",import.meta.url).href;
    const workerUrl=new URL("data:text/javascript,"+encodeURIComponent(`
      import {parentPort,workerData} from "node:worker_threads";
      import {DatabaseSync} from "node:sqlite";
      const {reserveDialogueWords}=await import(workerData.moduleUrl);
      const db=new DatabaseSync(workerData.path);
      db.exec("PRAGMA busy_timeout=5000");
      const draw=reserveDialogueWords(db,workerData.params);
      db.close();parentPort.postMessage(draw);
    `));
    const batches=await Promise.all(["a","b"].map(requestId=>new Promise<string[]>((resolve,reject)=>{
      const w=new Worker(workerUrl,{workerData:{moduleUrl,path,params:{userId:"u",exam:"ielts",eligibleWords:pool.slice(0,20),requestId}}});
      workers.push(w);w.once("error",reject);
      w.once("message",r=>r.ok?resolve(r.words.map((v:WrongWordCandidate)=>v.wordKey)):reject(Error(r.reason)));
    })));
    expect(new Set(batches.flat()).size).toBe(20);
  } finally {
    await Promise.all(workers.map(w=>w.terminate()));
    connection.close();rmSync(dir,{recursive:true,force:true});
  }
});

it("handles both 0-based and 1-based numbered turnsZh maps in translateDialoguePart", async () => {
  const { translateDialoguePart } = await import("./generator.ts");
  const turns = [{ speaker: "A" as const, text: "One." }, { speaker: "B" as const, text: "Two." }, { speaker: "A" as const, text: "Three." }];
  const zero = await translateDialoguePart({
    title: "Test", turns, apiKey: "mock",
    fetchImpl: async () => Response.json({ choices: [{ message: { content: JSON.stringify({ titleZh: "标题", turnsZh: { "0": "第一句", "1": "第二句", "2": "第三句" } }) } }] }),
  });
  expect(zero.turnsZh).toEqual(["第一句", "第二句", "第三句"]);
  const one = await translateDialoguePart({
    title: "Test", turns, apiKey: "mock",
    fetchImpl: async () => Response.json({ choices: [{ message: { content: JSON.stringify({ titleZh: "标题", turnsZh: { "1": "第一句", "2": "第二句", "3": "第三句" } }) } }] }),
  });
  expect(one.turnsZh).toEqual(["第一句", "第二句", "第三句"]);
});

it("allows repeated target occurrences, blanks every occurrence, and builds exact per-sentence blanks", () => {
  const assigned = words("book a room", "room", "deposit");
  const d = draft(assigned);
  d.turns[0].text = "We 😊 should book a room today. Let us also confirm the deposit early.";
  d.turns[3].text = "Can we keep that room open until Friday so the deposit stays refundable?";
  const res = validateDialoguePart({ draft: d, assigned, allPool: [...assigned, ...words("book")] });
  expect(res.ok).toBe(true);
  expect(res.blanks.filter((b) => b.answer === "room")).toHaveLength(2);
  expect(res.blanks.filter((b) => b.answer === "deposit")).toHaveLength(3);
  expect(res.blanks.filter((b) => b.answer === "book a room")).toHaveLength(1);
  const sentenceBlanks = res.sentenceItems.flatMap((s) =>
    s.blanks.map((b) => ({
      id: b.id,
      speaker: s.speaker,
      answer: b.answer,
      sliced: s.text.slice(b.charStart, b.charEnd),
    })),
  );
  expect(sentenceBlanks).toHaveLength(res.blanks.length);
  for (const sb of sentenceBlanks) {
    expect(sb.sliced.toLowerCase()).toBe(sb.answer.toLowerCase());
  }
  expect(res.sentenceItems[0].text).toBe("We 😊 should book a room today.");
  expect(res.sentenceItems[1].text).toBe("Let us also confirm the deposit early.");
  expect(res.sentenceItems[1].turn).toBe(0);
  expect(res.sentenceItems[1].blanks[0].answer).toBe("deposit");
});
