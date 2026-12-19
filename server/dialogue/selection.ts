import { randomUUID } from "node:crypto";
import type { DatabaseSync } from "node:sqlite";
import { immediate } from "../db.ts";
import type { ExamId, ReserveResult, WrongWordCandidate } from "./types.ts";

interface Scope { userId:string; exam:ExamId; eligibleWords:readonly WrongWordCandidate[]; now?:number }
function inspect(db:DatabaseSync,p:Scope) {
  const scope = [p.userId,p.exam];
  db.prepare("INSERT OR IGNORE INTO dialogue_cycles(user_id,exam,updated_at) VALUES(?,?,?)").run(...scope,p.now ?? Date.now());
  const cycle = Number(db.prepare("SELECT current_cycle FROM dialogue_cycles WHERE user_id=? AND exam=?").get(...scope)!.current_cycle);
  const args = [...scope,cycle];
  const rows = db.prepare("SELECT * FROM dialogue_words WHERE user_id=? AND exam=? AND cycle=?").all(...args);
  const history = new Map(rows.map(r=>[String(r.word_key),r]));
  const pool = [...new Map(p.eligibleWords.map(w=>[w.wordKey,w])).values()];
  const fresh = pool.filter(w=>history.get(w.wordKey)?.last_used_seq == null && !history.get(w.wordKey)?.reserved_job_id);
  const pending = db.prepare(`SELECT DISTINCT id FROM dialogue_jobs WHERE user_id=? AND exam=? AND cycle=?
    AND (status IN ('reserved','generating') OR id IN (SELECT DISTINCT reserved_job_id FROM dialogue_words WHERE user_id=? AND exam=? AND cycle=? AND reserved_job_id IS NOT NULL))`).all(...args,...args).map(r=>String(r.id));
  return {cycle,history,pool,fresh,pending};
}
function shuffle<T>(items:T[], random:()=>number) {
  for (let i=items.length-1;i>0;i--) {
    const j=Math.floor(random()*(i+1));
    [items[i],items[j]]=[items[j],items[i]];
  }
  return items;
}
export function reserveDialogueWords(db:DatabaseSync,p:Scope & {requestId:string; allowReuse?:boolean; lane?:"fast_cloud"|"bg_local"; random?:()=>number}):ReserveResult {
  return immediate(db,()=>{
    const previous=db.prepare("SELECT * FROM dialogue_jobs WHERE user_id=? AND request_id=?").get(p.userId,p.requestId);
    if (previous && !["released","failed"].includes(String(previous.status))) {
      return {ok:true,jobId:String(previous.id),cycle:Number(previous.cycle),version:Number(previous.version),reusedExisting:true,...JSON.parse(String(previous.words_json))};
    }
    const {cycle,history,pool,fresh,pending}=inspect(db,p);
    const counts={totalEligible:pool.length,freshAvailable:fresh.length,needed:Math.max(0,10-fresh.length)};
    if (previous) return {ok:false,reason:"released_request",...counts};
    if (pool.length<10) return {ok:false,reason:"too_few_words",...counts};
    const random=p.random ?? Math.random;
    const words=shuffle(fresh,random).slice(0,10);
    const freshCount=words.length;
    if (freshCount<10) {
      if (pending.length) return {ok:false,reason:"pending_jobs",pendingJobIds:pending,...counts};
      if (!freshCount) return {ok:false,reason:"cycle_complete",...counts};
      if (!p.allowReuse) return {ok:false,reason:"needs_top_up",...counts};
      const old=shuffle(pool.filter(w=>history.get(w.wordKey)?.last_used_seq != null),random);
      old.sort((a,b)=>Number(history.get(a.wordKey)!.last_used_seq)-Number(history.get(b.wordKey)!.last_used_seq));
      words.push(...old.slice(0,10-freshCount));
      shuffle(words,random);
    }
    const draw={words,freshCount,reusedOldCount:10-freshCount,...(p.lane?{lane:p.lane}:{})};
    const jobId=randomUUID(), now=p.now ?? Date.now();
    db.prepare("INSERT INTO dialogue_jobs(id,user_id,exam,cycle,request_id,status,words_json,created_at,updated_at) VALUES(?,?,?,?,?,'reserved',?,?,?)")
      .run(jobId,p.userId,p.exam,cycle,p.requestId,JSON.stringify(draw),now,now);
    const reserve=db.prepare(`INSERT INTO dialogue_words(user_id,exam,cycle,word_key,reserved_job_id,updated_at) VALUES(?,?,?,?,?,?)
      ON CONFLICT(user_id,exam,cycle,word_key) DO UPDATE SET reserved_job_id=excluded.reserved_job_id,updated_at=excluded.updated_at`);
    for (const word of words) reserve.run(p.userId,p.exam,cycle,word.wordKey,jobId,now);
    return {ok:true,jobId,cycle,version:1,reusedExisting:false,...draw};
  });
}
function settle(db:DatabaseSync,id:string,now:number, delivered?:readonly string[]) {
  const job=db.prepare("SELECT user_id,exam FROM dialogue_jobs WHERE id=?").get(id)!;
  const rows=db.prepare("SELECT word_key FROM dialogue_words WHERE reserved_job_id=?").all(id);
  const keptDeliveredWords:string[]=[], releasedWords:string[]=[];
  for (const row of rows) {
    const key=String(row.word_key);
    (delivered===undefined || delivered.includes(key) ? keptDeliveredWords : releasedWords).push(key);
  }
  if (keptDeliveredWords.length) {
    const seq=db.prepare("UPDATE dialogue_cycles SET next_seq=next_seq+1,updated_at=? WHERE user_id=? AND exam=? RETURNING next_seq-1 AS seq").get(now,job.user_id,job.exam)!.seq;
    const use=db.prepare("UPDATE dialogue_words SET last_used_seq=? WHERE reserved_job_id=? AND word_key=?");
    for (const key of keptDeliveredWords) use.run(seq,id,key);
  }
  db.prepare("UPDATE dialogue_words SET reserved_job_id=NULL,updated_at=? WHERE reserved_job_id=?").run(now,id);
  const status=delivered===undefined ? "completed" : keptDeliveredWords.length ? "partial" : "released";
  db.prepare("UPDATE dialogue_jobs SET status=?,updated_at=? WHERE id=?").run(status,now,id);
  return {releasedWords,keptDeliveredWords};
}
export function completeDialogueJob(db:DatabaseSync,p:{jobId:string;expectedVersion:number;now?:number}):
  {ok:true;usedWords:string[]} | {ok:false;reason:"not_found"|"version_mismatch"|"invalid_state"} {
  return immediate(db,()=>{
    const job=db.prepare("SELECT * FROM dialogue_jobs WHERE id=?").get(p.jobId);
    if (!job) return {ok:false,reason:"not_found"};
    if (job.version!==p.expectedVersion) return {ok:false,reason:"version_mismatch"};
    if (!["reserved","generating","completed"].includes(String(job.status))) return {ok:false,reason:"invalid_state"};
    if (job.status!=="completed") settle(db,p.jobId,p.now ?? Date.now());
    return {ok:true,usedWords:JSON.parse(String(job.words_json)).words.map((w:WrongWordCandidate)=>w.wordKey)};
  });
}
export function releaseDialogueJob(db:DatabaseSync,p:{jobId:string;deliveredWordKeys?:readonly string[];now?:number}) {
  return immediate(db,()=>{
    const job=db.prepare("SELECT status FROM dialogue_jobs WHERE id=?").get(p.jobId);
    if (!job || !["reserved","generating","partial","failed"].includes(String(job.status))) return {releasedWords:[],keptDeliveredWords:[]};
    return settle(db,p.jobId,p.now ?? Date.now(),p.deliveredWordKeys ?? []);
  });
}
export function restartDialogueCycle(db:DatabaseSync,p:Scope):{ok:true;cycle:number}|{ok:false;reason:"pending_jobs"|"cycle_incomplete";remainingFresh:number} {
  return immediate(db,()=>{
    const {cycle,fresh,pending}=inspect(db,p);
    if (pending.length || fresh.length) return {ok:false,reason:pending.length?"pending_jobs":"cycle_incomplete",remainingFresh:fresh.length};
    db.prepare("UPDATE dialogue_cycles SET current_cycle=current_cycle+1,updated_at=? WHERE user_id=? AND exam=?").run(p.now ?? Date.now(),p.userId,p.exam);
    return {ok:true,cycle:cycle+1};
  });
}
