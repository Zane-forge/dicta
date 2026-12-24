import { randomUUID } from "node:crypto";
import type { DatabaseSync } from "node:sqlite";
import { immediate } from "../db.ts";
import {
  isKindAllowedForExam,
  type ExamId,
  type ListeningKind,
  type PrefetchEnqueueResult,
  type ReserveResult,
  type WrongWordCandidate,
} from "./types.ts";

interface Scope { userId:string; exam:ExamId; kind?:ListeningKind; eligibleWords:readonly WrongWordCandidate[]; now?:number }

export function recordDialogueUserPref(
  db:DatabaseSync,
  p:{userId:string; exam:ExamId; kind:ListeningKind; now?:number},
) {
  const now=p.now ?? Date.now();
  db.prepare(
    `INSERT INTO dialogue_user_prefs(user_id, last_exam, last_kind, updated_at)
     VALUES(?,?,?,?)
     ON CONFLICT(user_id) DO UPDATE SET last_exam=excluded.last_exam, last_kind=excluded.last_kind, updated_at=excluded.updated_at`,
  ).run(p.userId,p.exam,p.kind,now);
}

export function getDialogueUserPref(db:DatabaseSync,userId:string):{exam:ExamId; kind:ListeningKind}|null {
  const row=db.prepare("SELECT last_exam, last_kind FROM dialogue_user_prefs WHERE user_id=?").get(userId);
  if (!row) return null;
  const exam=String(row.last_exam) as ExamId;
  if (exam!=="ielts" && exam!=="cet4" && exam!=="cet6") return null;
  const rawKind=String(row.last_kind);
  const kind:ListeningKind=isKindAllowedForExam(exam,rawKind) ? rawKind : "dialogue";
  return {exam,kind};
}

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
function settleWordsOnly(db:DatabaseSync,id:string,now:number) {
  const job=db.prepare("SELECT user_id,exam FROM dialogue_jobs WHERE id=?").get(id);
  if (!job) return [];
  const rows=db.prepare("SELECT word_key FROM dialogue_words WHERE reserved_job_id=?").all(id);
  const keys=rows.map(r=>String(r.word_key));
  if (keys.length) {
    const seq=db.prepare("UPDATE dialogue_cycles SET next_seq=next_seq+1,updated_at=? WHERE user_id=? AND exam=? RETURNING next_seq-1 AS seq").get(now,job.user_id,job.exam)!.seq;
    const use=db.prepare("UPDATE dialogue_words SET last_used_seq=? WHERE reserved_job_id=? AND word_key=?");
    for (const key of keys) use.run(seq,id,key);
  }
  db.prepare("UPDATE dialogue_words SET reserved_job_id=NULL,updated_at=? WHERE reserved_job_id=?").run(now,id);
  return keys;
}
function insertReservedJob(
  db:DatabaseSync,
  p:{userId:string; exam:ExamId; kind:ListeningKind; cycle:number; requestId:string; words:WrongWordCandidate[]; freshCount:number; lane?:"fast_cloud"|"bg_local"; isPrefetch:boolean; now:number},
) {
  const draw={words:p.words,freshCount:p.freshCount,reusedOldCount:10-p.freshCount,...(p.lane?{lane:p.lane}:{})};
  const jobId=randomUUID();
  const reqId=p.requestId || `prefetch:${jobId}`;
  db.prepare("INSERT INTO dialogue_jobs(id,user_id,exam,kind,cycle,request_id,status,words_json,is_prefetch,claimed_at,created_at,updated_at) VALUES(?,?,?,?,?,?,'reserved',?,?,NULL,?,?)")
    .run(jobId,p.userId,p.exam,p.kind,p.cycle,reqId,JSON.stringify(draw),p.isPrefetch ? 1 : 0,p.now,p.now);
  const reserve=db.prepare(`INSERT INTO dialogue_words(user_id,exam,cycle,word_key,reserved_job_id,updated_at) VALUES(?,?,?,?,?,?)
    ON CONFLICT(user_id,exam,cycle,word_key) DO UPDATE SET reserved_job_id=excluded.reserved_job_id,updated_at=excluded.updated_at`);
  for (const word of p.words) reserve.run(p.userId,p.exam,p.cycle,word.wordKey,jobId,p.now);
  return {jobId,draw};
}
function reserveCore(db:DatabaseSync,p:Scope & {requestId:string; allowReuse?:boolean; lane?:"fast_cloud"|"bg_local"; random?:()=>number}):ReserveResult {
  const kind:ListeningKind=p.kind ?? "dialogue";
  const previous=db.prepare("SELECT * FROM dialogue_jobs WHERE user_id=? AND request_id=?").get(p.userId,p.requestId);
  if (previous && !["released","failed"].includes(String(previous.status))) {
    return {ok:true,jobId:String(previous.id),cycle:Number(previous.cycle),version:Number(previous.version),kind:String(previous.kind ?? "dialogue") as ListeningKind,reusedExisting:true,claimedPrefetch:false,stagedReveal:false,...JSON.parse(String(previous.words_json))};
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
  const now=p.now ?? Date.now();
  const {jobId,draw}=insertReservedJob(db,{
    userId:p.userId,exam:p.exam,kind,cycle,requestId:p.requestId,words,freshCount,lane:p.lane,isPrefetch:false,now,
  });
  return {ok:true,jobId,cycle,version:1,kind,reusedExisting:false,claimedPrefetch:false,stagedReveal:false,...draw};
}
export function reserveDialogueWords(db:DatabaseSync,p:Scope & {requestId:string; allowReuse?:boolean; lane?:"fast_cloud"|"bg_local"; random?:()=>number}):ReserveResult {
  return immediate(db,()=>reserveCore(db,p));
}
/**
 * Atomically claims an unclaimed background prefetch job matching (userId, exam, kind)
 * or falls back to standard manual reservation (releasing any stale unclaimed prefetch
 * of a different exam/kind so the shared word pool is freed and per-user cap stays <= 1).
 */
export function claimOrReserveDialogueWords(
  db:DatabaseSync,
  p:Scope & {requestId:string; allowReuse?:boolean; lane?:"fast_cloud"|"bg_local"; random?:()=>number},
):ReserveResult {
  return immediate(db,()=>{
    const now=p.now ?? Date.now();
    const kind:ListeningKind=p.kind ?? "dialogue";
    const previous=db.prepare("SELECT * FROM dialogue_jobs WHERE user_id=? AND request_id=?").get(p.userId,p.requestId);
    if (previous && !["released","failed"].includes(String(previous.status))) {
      return {ok:true,jobId:String(previous.id),cycle:Number(previous.cycle),version:Number(previous.version),kind:String(previous.kind ?? "dialogue") as ListeningKind,reusedExisting:true,claimedPrefetch:false,stagedReveal:false,...JSON.parse(String(previous.words_json))};
    }
    if (previous) {
      const {pool,fresh}=inspect(db,p);
      return {ok:false,reason:"released_request",totalEligible:pool.length,freshAvailable:fresh.length,needed:Math.max(0,10-fresh.length)};
    }

    const pref=db.prepare(
      `SELECT * FROM dialogue_jobs
       WHERE user_id=? AND exam=? AND kind=? AND is_prefetch=1 AND claimed_at IS NULL
         AND status IN ('completed','generating','reserved')
       ORDER BY CASE status WHEN 'completed' THEN 0 WHEN 'generating' THEN 1 ELSE 2 END, created_at ASC
       LIMIT 1`,
    ).get(p.userId,p.exam,kind);

    if (pref) {
      const prefId=String(pref.id);
      const prefStatus=String(pref.status);
      const parsedWords=JSON.parse(String(pref.words_json)) as {
        words:WrongWordCandidate[]; freshCount:number; reusedOldCount:number; lane?:"fast_cloud"|"bg_local";
      };
      if (p.allowReuse===false && parsedWords.reusedOldCount>0) {
        const res=reserveCore(db,{...p,kind});
        if (res.ok) recordDialogueUserPref(db,{userId:p.userId,exam:p.exam,kind,now});
        return res;
      }

      if (prefStatus==="completed") {
        const readyCount=Number(
          db.prepare("SELECT count(*) AS n FROM dialogue_parts WHERE job_id=? AND status='ready'").get(prefId)?.n ?? 0,
        );
        if (readyCount===3) {
          const updated=db.prepare(
            "UPDATE dialogue_jobs SET claimed_at=?, request_id=?, updated_at=? WHERE id=? AND is_prefetch=1 AND claimed_at IS NULL",
          ).run(now,p.requestId,now,prefId);
          if (updated.changes) {
            settleWordsOnly(db,prefId,now);
            recordDialogueUserPref(db,{userId:p.userId,exam:p.exam,kind,now});
            return {
              ok:true,
              jobId:prefId,
              cycle:Number(pref.cycle),
              version:Number(pref.version),
              kind,
              reusedExisting:false,
              claimedPrefetch:true,
              stagedReveal:true,
              ...parsedWords,
            };
          }
        } else {
          // Defense in depth: never expose an incomplete prefetch as claimable.
          settle(db,prefId,now,[]);
        }
      } else {
        // Promote an in-flight (reserved/generating) prefetch job without returning pending_jobs.
        const ttsStarted=Boolean(
          db.prepare("SELECT 1 FROM dialogue_parts WHERE job_id=? AND status IN ('synthesizing','ready') LIMIT 1").get(prefId),
        );
        const nextWords=!ttsStarted ? {...parsedWords,lane:"fast_cloud" as const} : parsedWords;
        const updated=db.prepare(
          "UPDATE dialogue_jobs SET claimed_at=?, request_id=?, words_json=?, updated_at=? WHERE id=? AND is_prefetch=1 AND claimed_at IS NULL",
        ).run(now,p.requestId,JSON.stringify(nextWords),now,prefId);
        if (updated.changes) {
          recordDialogueUserPref(db,{userId:p.userId,exam:p.exam,kind,now});
          return {
            ok:true,
            jobId:prefId,
            cycle:Number(pref.cycle),
            version:Number(pref.version),
            kind,
            reusedExisting:false,
            claimedPrefetch:true,
            stagedReveal:false,
            ...nextWords,
          };
        }
      }
    }

    // No unclaimed prefetch matched (exam, kind). Release any stale unclaimed prefetch for another
    // exam/kind inside a SAVEPOINT so if manual reservation fails (e.g. too_few_words / pending_jobs),
    // the existing prefetch and its audio stay untouched.
    db.exec("SAVEPOINT before_supersede");
    const stalePrefetches=db.prepare(
      `SELECT id FROM dialogue_jobs
       WHERE user_id=? AND is_prefetch=1 AND claimed_at IS NULL
         AND status IN ('reserved','generating','completed')
         AND (exam != ? OR kind != ?)`,
    ).all(p.userId,p.exam,kind);
    const supersededPrefetchIds:string[]=[];
    for (const row of stalePrefetches) {
      const staleId=String(row.id);
      settle(db,staleId,now,[]);
      db.prepare("UPDATE dialogue_jobs SET failure_reason='superseded_by_kind_switch', lease_owner=NULL, lease_expires_at=NULL WHERE id=?").run(staleId);
      supersededPrefetchIds.push(staleId);
    }

    const res=reserveCore(db,{...p,kind});
    if (!res.ok) {
      db.exec("ROLLBACK TO before_supersede; RELEASE before_supersede");
      return res;
    }
    db.exec("RELEASE before_supersede");
    recordDialogueUserPref(db,{userId:p.userId,exam:p.exam,kind,now});
    if (supersededPrefetchIds.length) {
      return {...res,supersededPrefetchIds};
    }
    return res;
  });
}
/**
 * Quietly enqueues at most 1 low-cost (lane="bg_local") background prefetch set PER USER GLOBALLY
 * (for their latest active exam + kind) when the user has >= 10 eligible wrong words, no unclaimed
 * prefetch anywhere, no active manual job in that exam, and at least 1 fresh word remaining.
 */
export function enqueueDialoguePrefetch(
  db:DatabaseSync,
  p:Scope & {random?:()=>number},
):PrefetchEnqueueResult {
  return immediate(db,()=>{
    const kind:ListeningKind=p.kind ?? "dialogue";
    const existingPrefetch=db.prepare(
      `SELECT id FROM dialogue_jobs
       WHERE user_id=? AND is_prefetch=1 AND claimed_at IS NULL
         AND status IN ('reserved','generating','completed')
       LIMIT 1`,
    ).get(p.userId);
    if (existingPrefetch) {
      return {ok:false,reason:"already_has_prefetch",existingJobId:String(existingPrefetch.id)};
    }

    const activeManual=db.prepare(
      `SELECT id FROM dialogue_jobs
       WHERE user_id=? AND exam=? AND (is_prefetch=0 OR claimed_at IS NOT NULL)
         AND status IN ('reserved','generating')
       LIMIT 1`,
    ).get(p.userId,p.exam);
    if (activeManual) {
      return {ok:false,reason:"active_manual_job",existingJobId:String(activeManual.id)};
    }

    const {cycle,history,pool,fresh,pending}=inspect(db,p);
    if (pool.length<10) return {ok:false,reason:"too_few_words"};
    if (pending.length) return {ok:false,reason:"pending_jobs"};
    const random=p.random ?? Math.random;
    const words=shuffle(fresh,random).slice(0,10);
    const freshCount=words.length;
    if (!freshCount) return {ok:false,reason:"cycle_complete"};
    if (freshCount<10) {
      const old=shuffle(pool.filter(w=>history.get(w.wordKey)?.last_used_seq != null),random);
      old.sort((a,b)=>Number(history.get(a.wordKey)!.last_used_seq)-Number(history.get(b.wordKey)!.last_used_seq));
      words.push(...old.slice(0,10-freshCount));
      shuffle(words,random);
    }
    const now=p.now ?? Date.now();
    const {jobId,draw}=insertReservedJob(db,{
      userId:p.userId,exam:p.exam,kind,cycle,requestId:"",words,freshCount,lane:"bg_local",isPrefetch:true,now,
    });
    return {ok:true,jobId,exam:p.exam,kind,cycle,words:draw.words,freshCount:draw.freshCount,reusedOldCount:draw.reusedOldCount};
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
    const now=p.now ?? Date.now();
    // Unclaimed background prefetch keeps words reserved (without consuming last_used_seq)
    // until the user claims it or 30-day inactivity cleanup releases it.
    if (Number(job.is_prefetch)===1 && job.claimed_at==null) {
      if (job.status!=="completed") {
        db.prepare("UPDATE dialogue_jobs SET status='completed', updated_at=? WHERE id=?").run(now,p.jobId);
      }
      return {ok:true,usedWords:[]};
    }
    if (job.status!=="completed") settle(db,p.jobId,now);
    return {ok:true,usedWords:JSON.parse(String(job.words_json)).words.map((w:WrongWordCandidate)=>w.wordKey)};
  });
}
export function releaseDialogueJob(db:DatabaseSync,p:{jobId:string;deliveredWordKeys?:readonly string[];now?:number}) {
  return immediate(db,()=>{
    const job=db.prepare("SELECT status FROM dialogue_jobs WHERE id=?").get(p.jobId);
    if (!job || !["reserved","generating","completed","partial","failed"].includes(String(job.status))) return {releasedWords:[],keptDeliveredWords:[]};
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
