import { shanghaiDay } from "../src/lib/calendar.ts";
import { randomUUID, randomBytes, createHash } from "node:crypto";
import type { DatabaseSync } from "node:sqlite";
import type { Config } from "./config.ts";
import { immediate } from "./db.ts";
import { HttpError } from "./errors.ts";
import { grantRegistrationPoints } from "./points.ts";
import { requireConfigured, type SmsGateway } from "./sms/pnvs.ts";
import { LEGAL_TERMS_VERSION, LEGAL_PRIVACY_VERSION } from "../src/config.ts";

type Body = Record<string, unknown>;
export const iso = (ms: unknown) => new Date(Number(ms)).toISOString();
export const hash = (s: string) => createHash("sha256").update(s).digest("hex");
const invalidCode = () => new HttpError(400, "INVALID_CODE", "验证码错误");
const locked = () => new HttpError(429, "CODE_ATTEMPTS_EXCEEDED", "验证码尝试次数已达上限");
const used = () => new HttpError(409, "CODE_ALREADY_USED", "验证码已被使用");

function phoneOf(body: Body) {
  if (typeof body.phone !== "string" || !/^1[3-9]\d{9}$/.test(body.phone)) {
    throw new HttpError(400, "INVALID_PHONE", "请输入有效手机号");
  }
  return body.phone;
}

export function profile(db: DatabaseSync, id: string) {
  return db.prepare(`SELECT id, substr(phone,1,3)||'****'||substr(phone,-4) AS maskedPhone,
    nickname, avatar_id AS avatarId, terms_version AS termsVersion, privacy_version AS privacyVersion,
    COALESCE((SELECT balance_after FROM point_ledger WHERE user_id = users.id ORDER BY id DESC LIMIT 1), 0) AS pointsBalance,
    strftime('%Y-%m-%dT%H:%M:%fZ', agreed_at/1000.0,'unixepoch') AS agreedAt,
    strftime('%Y-%m-%dT%H:%M:%fZ', created_at/1000.0,'unixepoch') AS createdAt FROM users WHERE id=?`).get(id)!;
}

export function smsAuth(db: DatabaseSync, c: Config, gateway: SmsGateway, clock: () => number) {
  async function send(body: Body, ip: string) {
    requireConfigured(gateway);
    const phone = phoneOf(body);
    const id = randomUUID();
    const eventId = immediate(db, () => {
      const now = clock(), today = shanghaiDay(now);
      // Uncertain delivery (including a timeout) still counts against the quota.
      const last = db.prepare("SELECT MAX(created_at) AS t FROM sms_send_events WHERE phone=?").get(phone)!;
      const retry = Math.ceil((Number(last.t) + c.cooldownSeconds * 1000 - now) / 1000);
      if (last.t !== null && retry > 0) throw new HttpError(429, "SMS_COOLDOWN", "请稍后重试", { retryAfterSeconds: retry });
      const daily = db.prepare("SELECT count(*) AS n FROM sms_send_events WHERE phone=? AND day_key=?").get(phone, today)!;
      if (Number(daily.n) >= c.phoneDailyLimit) throw new HttpError(429, "SMS_PHONE_DAILY_LIMIT", "手机号今日发送次数已达上限");
      const counts = db.prepare(`SELECT count(*) FILTER (WHERE day_key=?) AS daily,
        count(*) FILTER (WHERE created_at>?) AS recent FROM sms_send_events WHERE ip=?`).get(today, now-c.ipWindowSeconds*1000, ip)!;
      if (Number(counts.daily) >= c.ipDailyLimit || Number(counts.recent) >= c.ipWindowLimit) {
        throw new HttpError(429, "SMS_IP_RATE_LIMIT", "当前地址发送次数已达上限");
      }
      db.prepare(`INSERT INTO sms_challenges(id,phone,ip,status,max_attempts,created_at,expires_at)
        VALUES(?,?,?,'pending',?,?,?)`).run(id,phone,ip,c.maxAttempts,now,now+c.validSeconds*1000);
      return db.prepare(`INSERT INTO sms_send_events(phone,ip,day_key,status,created_at)
        VALUES(?,?,?,'reserved',?)`).run(phone,ip,today,now).lastInsertRowid;
    });
    let receipt;
    try { receipt = await gateway.send(phone,id); }
    catch {
      immediate(db, () => {
        db.prepare("UPDATE sms_send_events SET status='failed' WHERE id=?").run(eventId);
        db.prepare("UPDATE sms_challenges SET status='failed' WHERE id=?").run(id);
      });
      throw new HttpError(502, "SMS_SEND_FAILED", "短信服务发送失败");
    }
    immediate(db, () => {
      // A delayed response from an older send must never supersede a newer delivered code.
      const newer = db.prepare("SELECT 1 FROM sms_send_events WHERE phone=? AND id>? AND status='sent'").get(phone,eventId);
      if (!newer) db.prepare("UPDATE sms_challenges SET status='expired' WHERE phone=? AND status='active'").run(phone);
      db.prepare("UPDATE sms_challenges SET status=?,biz_id=? WHERE id=?").run(newer ? "expired" : "active", receipt.bizId ?? null,id);
      db.prepare("UPDATE sms_send_events SET status='sent',request_id=? WHERE id=?").run(receipt.requestId ?? null,eventId);
    });
    return { ok: true, challengeId: id, cooldownSeconds: c.cooldownSeconds, expiresInSeconds: c.validSeconds };
  }

  function stateError(row: Record<string, unknown>) {
    if (row.status === "consumed") return used();
    if (row.status === "locked") return locked();
    if (row.status !== "active" || Number(row.expires_at) <= clock()) return new HttpError(400, "CODE_EXPIRED", "验证码已过期");
  }
  async function verify(body: Body, ip: string, agent: string) {
    requireConfigured(gateway);
    const phone = phoneOf(body);
    const code = body.code;
    if (typeof code !== "string" || code.length !== c.codeLength || /\D/.test(code)) throw invalidCode();
    for (const key of ["termsVersion", "privacyVersion"]) {
      if (body[key] !== undefined && (typeof body[key] !== "string" || !(body[key] as string).trim())) {
        throw new HttpError(400,"INVALID_LEGAL_VERSION","协议版本无效");
      }
    }
    const id = immediate(db, () => {
      const row = db.prepare(`SELECT * FROM sms_challenges WHERE phone=? AND status IN ('active','consumed','locked','expired')
        ORDER BY (status='active') DESC, created_at DESC,rowid DESC LIMIT 1`).get(phone);
      if (!row) throw invalidCode();
      const error = stateError(row);
      if (error) throw error;
      if (Number(row.attempts) + Number(row.in_flight) >= Number(row.max_attempts)) throw locked();
      if (body.agreedLegal !== true && !db.prepare("SELECT id FROM users WHERE phone=?").get(phone)) {
        throw new HttpError(400, "LEGAL_AGREEMENT_REQUIRED", "请先同意服务条款与隐私政策");
      }
      // Reserve one attempt before yielding so parallel guesses cannot bypass the cap.
      db.prepare("UPDATE sms_challenges SET in_flight=in_flight+1 WHERE id=?").run(row.id);
      return String(row.id);
    });
    let pass;
    try { pass = await gateway.verify(phone,id,code); }
    catch {
      db.prepare("UPDATE sms_challenges SET in_flight=in_flight-1 WHERE id=?").run(id);
      throw new HttpError(502, "SMS_VERIFY_FAILED", "短信核验服务暂不可用");
    }
    const result = immediate(db, () => {
      const row = db.prepare(`UPDATE sms_challenges SET in_flight=in_flight-1, attempts=attempts+?
        WHERE id=? RETURNING *`).get(pass ? 0 : 1,id)!;
      const error = stateError(row);
      if (error) return error;
      if (!pass) {
        if (Number(row.attempts) >= Number(row.max_attempts)) {
          db.prepare("UPDATE sms_challenges SET status='locked' WHERE id=?").run(id);
          return locked();
        }
        return invalidCode();
      }
      const now = clock();
      if (db.prepare("UPDATE sms_challenges SET status='consumed',consumed_at=? WHERE id=? AND status='active'").run(now,id).changes !== 1) throw used();
      const insert = db.prepare(`INSERT INTO users(id,phone,nickname,avatar_id,terms_version,privacy_version,agreed_at,created_at,updated_at)
        VALUES(?,?,?,'avatar-1',?,?,?,?,?) ON CONFLICT(phone) DO NOTHING`).run(randomUUID(),phone,`用户${phone.slice(-4)}`,
          String(body.termsVersion ?? LEGAL_TERMS_VERSION),String(body.privacyVersion ?? LEGAL_PRIVACY_VERSION),now,now,now);
      const userId = String(db.prepare("SELECT id FROM users WHERE phone=?").get(phone)!.id);
      const isNewUser = insert.changes === 1;
      const registrationPointsGranted = isNewUser
        ? grantRegistrationPoints(db, userId, now, c.pointsPolicy, false).granted
        : 0;
      const token = randomBytes(32).toString("base64url");
      db.prepare(`INSERT INTO sessions(id,token_hash,user_id,user_agent,ip,created_at,last_seen_at,expires_at)
        VALUES(?,?,?,?,?,?,?,?)`).run(randomUUID(),hash(token),userId,agent,ip,now,now,now+30*86400000);
      return { token, user: profile(db,userId), isNewUser, registrationPointsGranted };
    });
    if (result instanceof HttpError) throw result;
    return result;
  }
  return { send, verify };
}
