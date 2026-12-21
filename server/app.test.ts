import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { request, type IncomingHttpHeaders, type Server } from "node:http";
import { duplexPair } from "node:stream";
import { existsSync, mkdtempSync, readdirSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { DatabaseSync } from "node:sqlite";
import { createApp } from "./app.ts";
import { loadConfig } from "./config.ts";
import { openDb } from "./db.ts";
import { runMigrations } from "./migrate.ts";
import { MemoryStubSmsGateway } from "./sms/stub.ts";
import { PnvsSmsGateway, type SmsGateway } from "./sms/pnvs.ts";
import { hash } from "./auth.ts";
import { backfillExistingUsersPoints } from "./points.ts";
import { offsetDayKey } from "../src/lib/points/rules.ts";
import { emptyLearningSnapshot } from "../src/lib/sync/snapshot.ts";
import type { Client } from "@larksuiteoapi/node-sdk";

const feishu = vi.hoisted(() => ({
  upload: vi.fn<Client["im"]["v1"]["image"]["create"]>(),
  send: vi.fn<Client["im"]["v1"]["message"]["create"]>(),
}));
vi.mock("@larksuiteoapi/node-sdk", () => ({
  Client: class {
    im = { v1: { image: { create: feishu.upload }, message: { create: feishu.send } } };
  },
}));

const phone = "13800001234", other = "13900005678";
let dir: string, db: DatabaseSync, server: Server, stub: MemoryStubSmsGateway;
let config = loadConfig({});
let now: number;
function start(gateway: SmsGateway = stub) {
  db = openDb(join(dir,"db.sqlite"));
  runMigrations(db);
  server = createApp(db,config,gateway,() => now);
}
function restart(gateway?: SmsGateway) { db.close(); start(gateway); }
beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(),"dicta-test-"));
  config = loadConfig({});
  config.avatarDir = join(dir, "avatars");
  now = Date.parse("2026-12-16T12:00:00Z");
  stub = new MemoryStubSmsGateway();
  start();
});
afterEach(() => { db.close(); rmSync(dir,{recursive:true,force:true}); vi.restoreAllMocks(); });

// Node HTTP client and server exchange complete HTTP/1.1 messages without binding a port.
function call(method: string, path: string, body?: unknown, headers: Record<string,string> = {}) {
  return new Promise<{status:number; data:any; headers:IncomingHttpHeaders; cookie:string}>((resolve,reject) => {
    const [client,peer] = duplexPair();
    server.emit("connection",peer);
    const payload = Buffer.isBuffer(body) ? body : JSON.stringify(body);
    const req = request({method,path:"/api/"+path,headers:{host:"localhost","x-dicta-requested-with":"1",connection:"close","content-length":Buffer.byteLength(payload ?? ""),...headers},
      createConnection:() => client}, res => {
      const chunks: Buffer[] = [];
      res.on("data",chunk => chunks.push(chunk));
      res.on("error",reject);
      res.on("end",() => {
        try {
          const bytes = Buffer.concat(chunks);
          const data = res.headers["content-type"]?.startsWith("image/") ? bytes : JSON.parse(bytes.toString());
          resolve({status:res.statusCode!, data, headers:res.headers, cookie:res.headers["set-cookie"]?.[0] ?? ""});
        }
        catch (err) { reject(err); }
      });
    });
    req.on("error",reject);
    req.end(payload);
  });
}
const send = (p=phone,headers={}) => call("POST","auth/sms/send",{phone:p},headers);
const verify = (p=phone,code="123456",agreedLegal=true) => call("POST","auth/sms/verify",{phone:p,code,agreedLegal});
async function login(p=phone) {
  expect((await send(p)).status).toBe(200);
  const res = await verify(p);
  expect(res.status).toBe(200);
  return res.cookie.split(";")[0];
}
const error = (status:number,code:string) => ({status,data:{error:{code}}});

it("returns 503 on both routes with missing PNVS credentials", async () => {
  restart(new PnvsSmsGateway(config));
  expect((await call("GET","health")).data.smsConfigured).toBe(false);
  expect(await send()).toMatchObject(error(503,"SMS_CONFIG_MISSING"));
  expect(await verify()).toMatchObject(error(503,"SMS_CONFIG_MISSING"));
  expect(db.prepare("SELECT count(*) AS n FROM sms_send_events").get()?.n).toBe(0);
});

it("reserves before sending, including across connections", async () => {
  const gate = Promise.withResolvers<void>(), entered = Promise.withResolvers<void>();
  const original = stub.send.bind(stub);
  const spy = vi.spyOn(stub,"send").mockImplementation(async (p,id) => {
    entered.resolve(); await gate.promise; return original(p,id);
  });
  const first = send();
  await entered.promise;
  expect(db.prepare("SELECT status FROM sms_send_events").get()?.status).toBe("reserved");
  expect(db.prepare("SELECT status FROM sms_challenges").get()?.status).toBe("pending");
  expect(await send()).toMatchObject(error(429,"SMS_COOLDOWN"));
  gate.resolve();
  expect(await first).toMatchObject({status:200,data:{cooldownSeconds:60,expiresInSeconds:300}});
  expect(spy).toHaveBeenCalledTimes(1);
});

it("persists phone cooldown and daily quota across reopening; resets at Shanghai midnight", async () => {
  config.phoneDailyLimit=1;
  now=Date.parse("2026-12-16T15:58:00Z");
  await send(); restart();
  expect(await send()).toMatchObject({ ...error(429,"SMS_COOLDOWN"),data:{error:{code:"SMS_COOLDOWN",retryAfterSeconds:60}} });
  now+=60000;
  expect(await send()).toMatchObject(error(429,"SMS_PHONE_DAILY_LIMIT"));
  now+=60000;
  expect((await send()).status).toBe(200);
});
it("persists both IP limits and honors the first valid proxy address", async () => {
  Object.assign(config,{trustProxy:true,ipWindowLimit:1,ipDailyLimit:2});
  const headers = {"x-forwarded-for":"invalid, 192.0.2.1, 192.0.2.2"};
  await send(phone,headers); restart();
  expect(await send(other,{"x-real-ip":"192.0.2.1"})).toMatchObject(error(429,"SMS_IP_RATE_LIMIT"));
  now+=600000;
  expect((await send(other,headers)).status).toBe(200);
  now+=600000; restart();
  expect(await send(phone,headers)).toMatchObject(error(429,"SMS_IP_RATE_LIMIT"));
  expect((await send(phone,{"x-real-ip":"192.0.2.3",...headers})).status).toBe(200);
});
it("enforces consent, failed attempts, lockout and expiry", async () => {
  await send();
  expect(await verify(phone,"123456",false)).toMatchObject(error(400,"LEGAL_AGREEMENT_REQUIRED"));
  for(let i=1;i<5;i++) expect(await verify(phone,"000000")).toMatchObject(error(400,"INVALID_CODE"));
  expect(await verify(phone,"000000")).toMatchObject(error(429,"CODE_ATTEMPTS_EXCEEDED"));
  expect(await verify()).toMatchObject(error(429,"CODE_ATTEMPTS_EXCEEDED"));
  now+=60000; await send(); now+=300000;
  expect(await verify()).toMatchObject(error(400,"CODE_EXPIRED"));
});
it("atomically consumes concurrent first registrations and returns one user/session", async () => {
  await send();
  const entered = Promise.withResolvers<void>(), gate = Promise.withResolvers<void>();
  const spy = vi.spyOn(stub,"verify").mockImplementation(async () => {
    if(spy.mock.calls.length===2) entered.resolve();
    await gate.promise; return true;
  });
  const pair = Promise.all([verify(),verify()]);
  await entered.promise; gate.resolve();
  const results=(await pair).sort((a,b)=>a.status-b.status);
  expect(results[0]).toMatchObject({status:200,data:{isNewUser:true,user:{maskedPhone:"138****1234",nickname:"用户1234",avatarId:"avatar-1"}}});
  expect(JSON.stringify(results[0].data)).not.toContain(phone);
  expect(results[1]).toMatchObject(error(409,"CODE_ALREADY_USED"));
  expect(db.prepare("SELECT count(*) AS n FROM sessions").get()?.n).toBe(1);
  now+=60000; await send();
  expect(await verify(phone,"123456",false)).toMatchObject({data:{isNewUser:false,user:{id:results[0].data.user.id}}});
  expect(db.prepare("SELECT count(*) AS n FROM users").get()?.n).toBe(1);
});
it("stores only hashed tokens, updates profile, revokes other and current sessions",async () => {
  config.cookieSecure=true;
  await send(); const first=await verify();
  expect(first.cookie).toMatch(/HttpOnly; Path=\/; SameSite=Lax; Secure/);
  const cookie=first.cookie.split(";")[0];
  expect(db.prepare("SELECT token_hash FROM sessions").get()?.token_hash).toBe(hash(cookie.slice("dicta_sid=".length)));
  now+=60000; const second=await login();
  const headers={cookie:second};
  expect(await call("PATCH","account/profile",{nickname:" 甲 ",avatarId:"avatar-10"},headers)).toMatchObject({data:{user:{nickname:"甲",avatarId:"avatar-10"}}});
  expect((await call("PATCH","account/profile",{avatarId:"avatar-11"},headers)).status).toBe(400);
  expect(await call("POST","auth/logout-all",{},headers)).toMatchObject({data:{revokedCount:1}});
  expect((await call("GET","auth/me",undefined,{cookie})).data.authenticated).toBe(false);
  expect((await call("GET","auth/me",undefined,headers)).data.session.id).toBeTruthy();
  expect((await call("POST","auth/logout",{},headers)).cookie).toContain("Max-Age=0");
  expect((await call("GET","auth/me",undefined,headers)).data.authenticated).toBe(false);
});
it("requires CSRF marker and validates Origin or fallback Referer",async () => {
  for(const method of ["POST","PUT","PATCH","DELETE"]) {
    expect(await call(method,"auth/logout",{},{"x-dicta-requested-with":""})).toMatchObject(error(403,"CSRF_REJECTED"));
  }
  for(const headers of [{origin:"https://invalid.example"},{referer:"bad-url"}] as Record<string,string>[]) {
    expect(await call("POST","auth/logout",{},headers)).toMatchObject(error(403,"CSRF_REJECTED"));
  }
  expect((await call("POST","auth/logout",{},{referer:"http://localhost/account"})).status).toBe(200);
  config.allowedOrigins=["https://dicta.example"];
  expect((await call("POST","auth/logout",{},{origin:"https://dicta.example"})).status).toBe(200);
});
it("isolates snapshots, sanitizes payloads and detects concurrent revision conflicts",async () => {
  expect((await call("GET","learning/snapshot")).status).toBe(401);
  const a={cookie:await login()}, b={cookie:await login(other)};
  const base = (await call("GET","learning/snapshot",undefined,a)).data;
  expect(base).toMatchObject({revision:0,updatedAt:null,snapshot:{version:2}});
  const write = (baseRevision:number,snapshot:unknown) => call("PUT","learning/sync",{baseRevision,snapshot,userId:"another"},a);
  expect(await write(0,null)).toMatchObject(error(400,"INVALID_SNAPSHOT"));
  const changed = {...base.snapshot,meta:{removedNotebookIds:{item:new Date(now).toISOString()}}};
  const [ok,conflict]=(await Promise.all([write(0,changed),write(0,changed)])).sort((x,y)=>x.status-y.status);
  expect(ok).toMatchObject({status:200,data:{revision:1,snapshot:changed}});
  expect(conflict).toMatchObject({status:409,data:{error:{code:"SYNC_REVISION_CONFLICT"},revision:1,snapshot:ok.data.snapshot}});
  expect((await call("GET","learning/snapshot",undefined,b)).data).toMatchObject({revision:0,updatedAt:null,snapshot:base.snapshot});
  restart();
  expect((await call("GET","learning/snapshot",undefined,a)).data).toEqual(ok.data);
});
it("rejects bodies larger than 1 MiB",async () => {
  expect((await call("POST","auth/logout",{padding:"x".repeat(1024*1024)})).status).toBe(413);
});

it("retains the newest delivered challenge if send replies arrive out of order", async () => {
  const entered = Promise.withResolvers<void>();
  const release = Promise.withResolvers<void>();
  vi.spyOn(stub, "send").mockImplementationOnce(async (_phone, id) => {
    entered.resolve();
    await release.promise;
    return { bizId: id };
  });
  const slow = send();
  await entered.promise;
  now += 60000;
  const latest = await send();
  release.resolve();
  const first = await slow;
  const state = db.prepare("SELECT status FROM sms_challenges WHERE id=?");
  expect(state.get(first.data.challengeId)?.status).toBe("expired");
  expect(state.get(latest.data.challengeId)?.status).toBe("active");
  expect((await verify()).status).toBe(200);
});

it("bounds simultaneous guesses before contacting the provider", async () => {
  await send();
  const entered = Promise.withResolvers<void>();
  const release = Promise.withResolvers<void>();
  const spy = vi.spyOn(stub, "verify").mockImplementation(async () => {
    if (spy.mock.calls.length === config.maxAttempts) entered.resolve();
    await release.promise;
    return false;
  });
  const guesses = Promise.all(Array.from({ length: config.maxAttempts }, () => verify(phone, "000000")));
  await entered.promise;
  expect(await verify()).toMatchObject(error(429, "CODE_ATTEMPTS_EXCEEDED"));
  expect(spy).toHaveBeenCalledTimes(config.maxAttempts);
  release.resolve();
  const replies = await guesses;
  expect(replies.filter(reply => reply.status === 429)).toHaveLength(1);
  expect(db.prepare("SELECT attempts,status FROM sms_challenges").get()).toMatchObject({ attempts: 5, status: "locked" });
});

it("checks expiration again after the external verification returns", async () => {
  await send();
  vi.spyOn(stub, "verify").mockImplementationOnce(async () => {
    now += config.validSeconds * 1000;
    return true;
  });
  expect(await verify()).toMatchObject(error(400, "CODE_EXPIRED"));
  expect(db.prepare("SELECT count(*) AS n FROM sessions").get()?.n).toBe(0);
});

it("revokes all sessions only for the authenticated account", async () => {
  const a = await login();
  const b = await login(other);
  now += 60000;
  const a2 = await login();
  expect(await call("POST", "auth/logout-all", { scope: "all" }, { cookie: a })).toMatchObject({
    status: 200, data: { ok: true, revokedCount: 2 },
  });
  expect((await call("GET", "auth/me", undefined, { cookie: a2 })).data.authenticated).toBe(false);
  expect((await call("GET", "auth/me", undefined, { cookie: b })).data.authenticated).toBe(true);
});

it("blocks cross-tab writes when X-Dicta-Expected-User does not match active cookie session", async () => {
  const aMe = (await call("GET", "auth/me", undefined, { cookie: await login(phone) })).data;
  now += 60000;
  const bCookie = await login(other);
  const bSnap = await call("GET", "learning/snapshot", undefined, { cookie: bCookie });
  expect(bSnap.status).toBe(200);

  const tampered = { ...bSnap.data.snapshot, meta: { ...bSnap.data.snapshot.meta, removedNotebookIds: { x: new Date(now).toISOString() } } };
  const rejected = await call(
    "PUT",
    "learning/sync",
    { baseRevision: 0, snapshot: tampered },
    { cookie: bCookie, "x-dicta-expected-user": aMe.user.id },
  );
  expect(rejected).toMatchObject(error(409, "ACCOUNT_MISMATCH"));
  expect((await call("GET", "learning/snapshot", undefined, { cookie: bCookie })).data.revision).toBe(0);

  const rejectedLogout = await call(
    "POST",
    "auth/logout",
    {},
    { cookie: bCookie, "x-dicta-expected-user": aMe.user.id },
  );
  expect(rejectedLogout).toMatchObject(error(409, "ACCOUNT_MISMATCH"));
  expect((await call("GET", "auth/me", undefined, { cookie: bCookie })).data.authenticated).toBe(true);
});

const png = Buffer.from("89504e470d0a1a0a00ff", "hex");
const upload = (bytes: Buffer, headers: Record<string,string> = {}) => call("POST", "account/avatar", bytes, headers);

it("checks avatar upload authorization before reading the file", async () => {
  const fake = Buffer.from("fake.jpg");
  expect(await upload(fake, {"content-disposition": 'attachment; filename="fake.jpg"'}))
    .toMatchObject(error(401, "UNAUTHENTICATED"));
  const cookie = await login();
  expect(await upload(fake, {cookie, "x-dicta-requested-with": ""})).toMatchObject(error(403, "CSRF_REJECTED"));
  expect(await upload(fake, {cookie, "x-dicta-expected-user": "other"})).toMatchObject(error(409, "ACCOUNT_MISMATCH"));
  expect(existsSync(config.avatarDir)).toBe(false);
});

it("rejects empty, mislabeled and oversized avatar files", async () => {
  const headers = {cookie: await login(), "content-type": "image/jpeg"};
  for (const [bytes, status, code, message] of [
    [Buffer.alloc(0), 400, "INVALID_AVATAR_FILE", "请选择有效图片"],
    [Buffer.from("fake.jpg"), 400, "INVALID_AVATAR_FILE", "仅支持 PNG、JPG、WebP 格式图片"],
    [Buffer.alloc(256 * 1024 + 1), 413, "AVATAR_TOO_LARGE", "压缩后头像不能超过 256KB"],
  ] as const) {
    expect(await upload(bytes, headers)).toMatchObject({status, data: {error: {code, message}}});
  }
  expect(existsSync(config.avatarDir)).toBe(false);
});

it("serves all three avatar formats publicly and removes replaced files", async () => {
  const headers = {cookie: await login(), "content-type": "text/plain"};
  const maxPng = Buffer.alloc(256 * 1024);
  png.copy(maxPng);
  let latest = "";
  for (const [bytes, ext, mime] of [
    [maxPng, "png", "image/png"],
    [Buffer.from("ffd8ff43", "hex"), "jpg", "image/jpeg"],
    [Buffer.from("RIFF0000WEBP"), "webp", "image/webp"],
  ] as const) {
    const reply = await upload(bytes, headers);
    expect(reply.status).toBe(200);
    expect(reply.data.user.avatarId).toMatch(new RegExp("^custom:[a-f0-9]{32}\\." + ext + "$"));
    latest = reply.data.user.avatarId.slice(7);
    expect(readdirSync(config.avatarDir)).toEqual([latest]);
    const image = await call("GET", "avatars/" + latest);
    expect(image.status).toBe(200);
    expect(image.headers).toMatchObject({
      "content-type": mime, "content-length": String(bytes.length), "x-content-type-options": "nosniff",
      "cache-control": "public, max-age=31536000, immutable",
    });
    expect(bytes.equals(image.data)).toBe(true);
  }
  expect(await call("PATCH", "account/profile", {nickname: "甲"}, headers))
    .toMatchObject({status: 200, data: {user: {avatarId: "custom:" + latest}}});
  expect(existsSync(join(config.avatarDir, latest))).toBe(true);
  expect(await call("PATCH", "account/profile", {avatarId: "avatar-2"}, headers))
    .toMatchObject({status: 200, data: {user: {avatarId: "avatar-2"}}});
  expect(readdirSync(config.avatarDir)).toEqual([]);
  for (const file of [latest, "../db.sqlite", "%2e%2e%2fdb.sqlite"]) {
    expect(await call("GET", "avatars/" + file))
      .toMatchObject({status: 404, data: {error: {code: "NOT_FOUND", message: "头像不存在"}}});
  }
});

it("removes the new file and retains the old avatar if the database update fails", async () => {
  const headers = {cookie: await login()};
  const {data} = await upload(png, headers);
  db.exec("CREATE TRIGGER fail_avatar BEFORE UPDATE OF avatar_id ON users BEGIN SELECT RAISE(ABORT, 'failed'); END");
  expect(await upload(png, headers)).toMatchObject(error(500, "INTERNAL_ERROR"));
  expect(readdirSync(config.avatarDir)).toEqual([data.user.avatarId.slice(7)]);
  expect((await call("GET", "auth/me", undefined, headers)).data.user.avatarId).toBe(data.user.avatarId);
});

it("records one check-in per account and Shanghai day across retries and restarts", async () => {
  const path = "account/check-in";
  expect((await call("POST",path)).status).toBe(401);
  const a = { cookie: await login() }, b = { cookie: await login(other) };
  now = Date.parse("2026-12-16T15:59:59Z");
  expect((await call("GET",path,undefined,a)).data).toMatchObject({ day:"2026-12-16", checked:false, recentDays:[], totalDays:0, refreshAfterMs:1000 });
  const writes = await Promise.all([call("POST",path,{},a), call("POST",path,{},a)]);
  expect(writes.filter(r => r.data.created)).toHaveLength(1);
  expect(writes.every(r => r.data.checked && r.data.totalDays === 1)).toBe(true);
  restart();
  expect((await call("GET",path,undefined,a)).data).toMatchObject({ checked:true, totalDays:1, recentDays:["2026-12-16"] });
  expect((await call("GET",path,undefined,b)).data).toMatchObject({ checked:false, totalDays:0 });
  now += 1000;
  expect((await call("GET",path,undefined,a)).data).toMatchObject({ day:"2026-12-17", checked:false, totalDays:1 });
  expect((await call("POST",path,{},a)).data).toMatchObject({ created:true, totalDays:2, recentDays:["2026-12-16", "2026-12-17"] });
});

it("grants registration points once and never duplicates on subsequent logins", async () => {
  await send(phone);
  const first = await verify(phone);
  expect(first.status).toBe(200);
  expect(first.data).toMatchObject({
    isNewUser: true,
    registrationPointsGranted: 100,
    user: { pointsBalance: 100 },
  });
  expect((await call("GET", "auth/me", undefined, { cookie: first.cookie })).data.user.pointsBalance).toBe(100);

  now += config.cooldownSeconds * 1000;
  await send(phone);
  const second = await verify(phone);
  expect(second.status).toBe(200);
  expect(second.data).toMatchObject({
    isNewUser: false,
    registrationPointsGranted: 0,
    user: { pointsBalance: 100 },
  });
  const overview = await call("GET", "account/points", undefined, { cookie: second.cookie });
  expect(overview.data.balance).toBe(100);
  expect(overview.data.entries).toHaveLength(1);
  expect(overview.data.entries[0]).toMatchObject({ reason: "register", delta: 100, balanceAfter: 100, isBackfill: false });
});

it("awards rolling streak bonuses, stacks milestones, resets on gap, and paginates ledger", async () => {
  const cookie = await login();
  const headers = { cookie };
  const DAY = 86_400_000;

  // 连续打卡 7 天：第 7 天触发 daily(+10) + streak_7(+20) = +30
  now = Date.parse("2026-01-01T04:00:00Z");
  for (let day = 1; day <= 6; day++) {
    const res = await call("POST", "account/check-in", {}, headers);
    expect(res.data).toMatchObject({
      created: true,
      currentStreak: day,
      awardedPoints: 10,
      pointsBalance: 100 + day * 10,
    });
    now += DAY;
  }
  const day7 = await call("POST", "account/check-in", {}, headers);
  expect(day7.data).toMatchObject({
    created: true,
    currentStreak: 7,
    awardedPoints: 30,
    pointsBalance: 190,
    nextMilestone: { targetStreak: 14, daysRemaining: 7, bonusPoints: 20 },
  });
  expect(day7.data.awards.map((a: { points: number }) => a.points)).toEqual([10, 20]);

  // 当天重复打卡不重复发分
  const dup = await call("POST", "account/check-in", {}, headers);
  expect(dup.data).toMatchObject({ created: false, awardedPoints: 0, pointsBalance: 190 });

  // 漏打 1 天（跳过 2026-01-08），1 月 9 日查询连签应归零，再打卡从第 1 天重新累计且保留原余额
  now += 2 * DAY;
  expect((await call("GET", "account/check-in", undefined, headers)).data).toMatchObject({
    checked: false,
    currentStreak: 0,
    longestStreak: 7,
    pointsBalance: 190,
  });
  const afterGap = await call("POST", "account/check-in", {}, headers);
  expect(afterGap.data).toMatchObject({
    created: true,
    currentStreak: 1,
    longestStreak: 7,
    awardedPoints: 10,
    pointsBalance: 200,
  });

  // 校验分页接口和非法参数拦截
  expect(await call("GET", "account/points?limit=0", undefined, headers)).toMatchObject(error(400, "INVALID_QUERY"));
  expect(await call("GET", "account/points?cursor=abc", undefined, headers)).toMatchObject(error(400, "INVALID_QUERY"));

  const page1 = await call("GET", "account/points?limit=4", undefined, headers);
  expect(page1.status).toBe(200);
  expect(page1.data.entries).toHaveLength(4);
  expect(page1.data.nextCursor).toBeTypeOf("number");

  const allEntries = [...page1.data.entries];
  let cursor = page1.data.nextCursor as number | null;
  while (cursor !== null) {
    const nextPage = await call("GET", `account/points?limit=4&cursor=${cursor}`, undefined, headers);
    expect(nextPage.status).toBe(200);
    allEntries.push(...nextPage.data.entries);
    cursor = nextPage.data.nextCursor;
  }
  const sumDeltas = allEntries.reduce((sum: number, item: { delta: number }) => sum + item.delta, 0);
  expect(sumDeltas).toBe(200);
  expect(page1.data.balance).toBe(200);
  expect(page1.data.totalEarned).toBe(200);
});

it("stacks 30/90/180/365 milestones accurately and continues cycling after 365 days", async () => {
  const cookie = await login();
  const headers = { cookie };
  const userId = (await call("GET", "auth/me", undefined, headers)).data.user.id as string;

  // 预写入连续 89 天打卡（2025-01-01 ~ 2025-03-30），测试第 90 天叠加月+季奖
  const insertCheckIn = db.prepare("INSERT INTO daily_check_ins(user_id,day_key,checked_at) VALUES(?,?,?)");
  for (let i = 0; i < 89; i++) {
    insertCheckIn.run(userId, offsetDayKey("2025-01-01", i), Date.parse("2025-01-01T04:00:00Z") + i * 86_400_000);
  }
  now = Date.parse("2025-03-31T04:00:00Z"); // 第 90 天
  const day90 = await call("POST", "account/check-in", {}, headers);
  expect(day90.data).toMatchObject({
    created: true,
    currentStreak: 90,
    awardedPoints: 410, // 10 + 100 + 300
  });
  expect(day90.data.awards.map((a: { milestoneId?: string; reason: string }) => a.milestoneId ?? a.reason)).toEqual([
    "daily_check_in",
    "streak_30",
    "streak_90",
  ]);

  // 补到第 364 天，测试第 365 天年度全勤 (+1510) 以及第 371 天继续循环触发周奖 (+30)
  for (let i = 90; i < 364; i++) {
    insertCheckIn.run(userId, offsetDayKey("2025-01-01", i), Date.parse("2025-01-01T04:00:00Z") + i * 86_400_000);
  }
  now = Date.parse("2025-12-31T04:00:00Z"); // 第 365 天
  const day365 = await call("POST", "account/check-in", {}, headers);
  expect(day365.data).toMatchObject({
    created: true,
    currentStreak: 365,
    recentDays: Array.from({ length: 120 }, (_, i) => offsetDayKey("2025-12-31", i - 119)),
    awardedPoints: 1510,
    nextMilestone: { targetStreak: 371, daysRemaining: 6, bonusPoints: 20 },
  });

  for (let i = 365; i < 370; i++) {
    insertCheckIn.run(userId, offsetDayKey("2025-01-01", i), Date.parse("2025-01-01T04:00:00Z") + i * 86_400_000);
  }
  now = Date.parse("2026-01-06T04:00:00Z"); // 第 371 天
  const day371 = await call("POST", "account/check-in", {}, headers);
  expect(day371.data).toMatchObject({ created: true, currentStreak: 371, awardedPoints: 30 });
});

it("backfills existing v2 users and historical check-ins idempotently on v3 migration", () => {
  const legacyDb = openDb(join(dir, "legacy.sqlite"));
  try {
    legacyDb.exec(`
      CREATE TABLE schema_migrations(version INTEGER PRIMARY KEY);
      CREATE TABLE users(id TEXT PRIMARY KEY, phone TEXT NOT NULL UNIQUE, nickname TEXT NOT NULL,
        avatar_id TEXT NOT NULL, terms_version TEXT NOT NULL, privacy_version TEXT NOT NULL,
        agreed_at INTEGER NOT NULL, created_at INTEGER NOT NULL, updated_at INTEGER NOT NULL);
      CREATE TABLE daily_check_ins(user_id TEXT NOT NULL REFERENCES users(id), day_key TEXT NOT NULL,
        checked_at INTEGER NOT NULL, PRIMARY KEY(user_id, day_key));
      INSERT INTO schema_migrations VALUES(1),(2);
    `);
    const createdAt = Date.parse("2026-11-01T04:00:00Z");
    legacyDb
      .prepare("INSERT INTO users VALUES(?,?,?,?,?,?,?,?,?)")
      .run("u-old", "13800009999", "老用户", "avatar-1", "v1", "v1", createdAt, createdAt, createdAt);
    const ins = legacyDb.prepare("INSERT INTO daily_check_ins VALUES(?,?,?)");
    // 连续 7 天 + 断签 1 天 + 连续 2 天 => 注册 100 + 7*10 + 周奖 20 + 2*10 = 210
    for (let i = 0; i < 7; i++) ins.run("u-old", offsetDayKey("2026-11-01", i), createdAt + i * 86_400_000);
    ins.run("u-old", "2026-11-09", createdAt + 8 * 86_400_000);
    ins.run("u-old", "2026-11-10", createdAt + 9 * 86_400_000);

    runMigrations(legacyDb);
    const rows = legacyDb.prepare("SELECT reason, delta, balance_after, is_backfill FROM point_ledger ORDER BY id ASC").all();
    expect(rows.length).toBe(11); // 1 register + 9 daily + 1 streak_7
    expect(rows.every((r) => Number(r.is_backfill) === 1)).toBe(true);
    expect(Number(rows[rows.length - 1].balance_after)).toBe(210);

    // 重复执行迁移和补发函数绝不重复记账
    runMigrations(legacyDb);
    backfillExistingUsersPoints(legacyDb);
    expect(legacyDb.prepare("SELECT COUNT(*) AS n FROM point_ledger").get()?.n).toBe(11);
  } finally {
    legacyDb.close();
  }
});

it("preserves server shadowing records when an older client omits the shadowing field on sync", async () => {
  const cookie = await login("13800138091");
  const headers = { cookie };
  const initialSnap = emptyLearningSnapshot();
  initialSnap.shadowing = {
    version: 1,
    sections: {
      "cam16:t1s1": {
        sentences: {
          "1": {
            sentenceIndex: 1,
            bestGrade: "A",
            bestScore: 95,
            lastGrade: "A",
            lastScore: 95,
            attempts: 1,
            updatedAt: "2026-12-20T00:00:00.000Z",
          },
        },
        updatedAt: "2026-12-20T00:00:00.000Z",
      },
    },
  };
  const first = await call("PUT", "learning/sync", { baseRevision: 0, snapshot: initialSnap }, headers);
  expect(first.status).toBe(200);
  expect(first.data.snapshot.shadowing?.sections["cam16:t1s1"]?.sentences["1"]?.bestScore).toBe(95);

  // Older client sends a snapshot without the `shadowing` property at all.
  const legacySnap = emptyLearningSnapshot();
  delete (legacySnap as { shadowing?: unknown }).shadowing;
  const second = await call("PUT", "learning/sync", { baseRevision: 1, snapshot: legacySnap }, headers);
  expect(second.status).toBe(200);
  expect(second.data.snapshot.shadowing?.sections["cam16:t1s1"]?.sentences["1"]?.bestScore).toBe(95);
});

it("rejects feedback with 401 when client claims a logged-in user but session is expired", async () => {
  const cookie = await login("13800138092");
  const me = await call("GET", "auth/me", undefined, { cookie });
  const userId = String(me.data.user.id);
  await call("POST", "auth/logout", {}, { cookie });

  const expired = await call(
    "POST",
    "feedback",
    { category: "feature", content: "登录过期时提交的反馈" },
    { cookie, "x-dicta-expected-user": userId },
  );
  expect(expired.status).toBe(401);
  expect(expired.data.error?.code).toBe("UNAUTHENTICATED");

  // Pure guest submission (without x-dicta-expected-user) still succeeds with rewardEligible=false.
  const guest = await call("POST", "feedback", { category: "feature", content: "纯游客反馈" }, {});
  expect(guest.status).toBe(200);
  expect(guest.data.rewardEligible).toBe(false);
  expect(guest.data.rewardPoints).toBe(0);
});

const admin = { authorization: "Bearer test-admin", "x-dicta-requested-with": "" };

it("authenticates all feedback management routes before CSRF and body parsing", async () => {
  for (const [method, path] of [
    ["GET", "admin/feedback"], ["GET", "admin/feedback/fb_missing/image"],
    ["POST", "admin/feedback/dismiss"], ["POST", "admin/feedback/adopt"],
  ]) {
    const body = method === "POST" ? Buffer.from("{") : undefined;
    config.feedbackAdminToken = "";
    expect(await call(method, path, body, admin)).toMatchObject(error(404, "NOT_FOUND"));
    config.feedbackAdminToken = "test-admin";
    expect(await call(method, path, body, { authorization: "Bearer wrong" })).toMatchObject(error(401, "UNAUTHORIZED"));
  }
});

it("lists stable filtered pages with masked users and global Shanghai-day totals", async () => {
  config.feedbackAdminToken = "test-admin";
  const midnight = Date.parse("2026-12-20T00:00:00+08:00");
  now = midnight + 10;
  const cookie = await login();
  const submit = (category: string, headers = {}) => call("POST", "feedback", { category, content: "测试", pagePath: "/" }, headers);
  now = midnight - 1;
  const old = (await submit("content")).data;
  now = midnight;
  const member = (await submit("feature", { cookie })).data;
  const guest = (await submit("feature")).data;
  const review = await call("POST", "admin/feedback/dismiss", { feedbackId: old.id }, admin);
  expect(review.data).toEqual({ id: old.id, status: "dismissed", reviewedAt: new Date(now).toISOString() });
  now += 1000;
  expect((await call("POST", "admin/feedback/dismiss", { feedbackId: old.id }, admin)).data).toEqual(review.data);
  const query = "admin/feedback?category=feature&status=pending&limit=1";
  const list = (suffix = "") => call("GET", query + suffix, undefined, admin);
  const ordered = [guest.id, member.id].sort().reverse();
  const first = (await list()).data;
  const second = (await list("&cursor=" + first.nextCursor)).data;
  const summary = { total: 3, pending: 2, adopted: 0, dismissed: 1, today: 2 };
  expect(first).toMatchObject({ summary, nextCursor: midnight + "_" + ordered[0] });
  expect(second).toMatchObject({ summary, nextCursor: null });
  const items = [...first.items, ...second.items];
  expect(items.map(item => item.id)).toEqual(ordered);
  expect(items.find(item => item.id === member.id)).toMatchObject({
    user: { id: expect.any(String), nickname: expect.any(String), phoneMasked: "138****1234" },
    createdAt: new Date(midnight).toISOString(), reviewedAt: null, category: "feature",
    hasImage: false, content: "测试", pagePath: "/", pointsAwarded: 0, exam: null, visualMode: null, appearance: null,
  });
  expect(items.find(item => item.id === guest.id).user).toBeNull();
  expect((await call("GET", "admin/feedback?status=dismissed", undefined, admin)).data.items)
    .toMatchObject([{ id: old.id, reviewedAt: review.data.reviewedAt }]);
  expect((await call("POST", "admin/feedback/adopt", { feedbackId: member.id }, admin)).data.newlyGranted).toBe(100);
  expect(await call("POST", "admin/feedback/dismiss", { feedbackId: member.id }, admin))
    .toMatchObject(error(409, "FEEDBACK_ALREADY_ADOPTED"));
  expect(await call("POST", "admin/feedback/dismiss", {}, admin)).toMatchObject(error(400, "INVALID_FEEDBACK_ID"));
  expect(await call("POST", "admin/feedback/dismiss", { feedbackId: "fb_missing" }, admin))
    .toMatchObject(error(404, "FEEDBACK_NOT_FOUND"));
  for (const q of ["status=x", "category=", "limit=0", "limit=101", "limit=1.2", "cursor=1", "cursor=x_fb_a"]) {
    expect(await call("GET", "admin/feedback?" + q, undefined, admin)).toMatchObject(error(400, "INVALID_QUERY"));
  }
});

it("serves private screenshot bytes and rejects missing or unsafe paths", async () => {
  config.feedbackAdminToken = "test-admin";
  config.feedbackDir = join(dir, "screenshots");
  const bytes = Buffer.from("89504e470d0a1a0a", "hex");
  const created = await call("POST", "feedback", {
    category: "experience", content: "有图", imageDataUrl: "data:image/png;base64," + bytes.toString("base64"),
  });
  const image = (id: string) => call("GET", "admin/feedback/" + id + "/image", undefined, admin);
  const id = created.data.id;
  expect(await image(id)).toMatchObject({ status: 200, data: bytes, headers: {
    "content-type": "image/png", "content-length": String(bytes.length),
    "cache-control": "no-store", "x-content-type-options": "nosniff",
  } });
  for (const name of ["../db.sqlite", "0".repeat(32) + ".jpg", null]) {
    db.prepare("UPDATE user_feedback SET image_file=? WHERE id=?").run(name, id);
    expect(await image(id)).toMatchObject(error(404, "NOT_FOUND"));
  }
  expect(await image("%2e%2e%2fdb.sqlite")).toMatchObject(error(404, "NOT_FOUND"));
  expect(await image("fb_missing")).toMatchObject(error(404, "NOT_FOUND"));
});

it("responds after commit while the notifier is pending and handles its rejection", async () => {
  Object.assign(config, { feishuAppId: "app", feishuAppSecret: "secret", feishuChatId: "chat" });
  const gate = Promise.withResolvers<void>();
  const notifier = vi.fn(() => gate.promise);
  const log = vi.spyOn(console, "error").mockImplementation(() => {});
  server = createApp(db, config, stub, () => now, undefined, undefined, notifier);
  expect((await call("POST", "feedback", {})).status).toBe(400);
  expect(notifier).not.toHaveBeenCalled();
  const response = await call("POST", "feedback", { category: "feature", content: "  建议  " });
  expect(response.status).toBe(200);
  expect(notifier).toHaveBeenCalledWith(expect.objectContaining({ id: response.data.id, content: "建议", user: null }), config);
  gate.reject(new Error("notification failed"));
  await vi.waitFor(() => expect(log).toHaveBeenCalled());
});

it.each(["", "partial"])("pushes feedback to the webhook with app configuration '%s'", async (appId) => {
  config.feishuWebhookUrl = "https://example.invalid/hook";
  config.feishuAppId = appId;
  const post = vi.spyOn(globalThis, "fetch").mockResolvedValue(Response.json({ code: 0 }));
  server = createApp(db, config, stub);
  expect((await call("POST", "feedback", { category: "feature", content: "建议" })).status).toBe(200);
  expect(post).toHaveBeenCalledWith(config.feishuWebhookUrl, expect.objectContaining({ method: "POST" }));
  expect(JSON.parse(String(post.mock.calls[0][1]?.body)).card.elements).not.toContainEqual(
    expect.objectContaining({ tag: "action" }),
  );
});

it.each(["uploaded", "rejected", "missing key"])("sends an app card when the screenshot upload is %s", async (outcome) => {
  Object.assign(config, {
    feishuAppId: "app", feishuAppSecret: "secret", feishuChatId: "chat",
    feishuWebhookUrl: "https://example.invalid/hook", adminPublicUrl: "https://example.invalid/#/admin",
    feedbackDir: join(dir, "feedback"),
  });
  const webhook = vi.spyOn(globalThis, "fetch").mockRejectedValue(new Error("unexpected webhook"));
  const log = vi.spyOn(console, "error").mockImplementation(() => {});
  feishu.upload.mockReset();
  feishu.send.mockReset().mockResolvedValue({ code: 0 });
  if (outcome === "rejected") feishu.upload.mockRejectedValue(new Error("offline"));
  else feishu.upload.mockResolvedValue(outcome === "uploaded" ? { image_key: "img_key" } : null);
  server = createApp(db, config, stub);
  const png = "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==";
  const response = await call("POST", "feedback", {
    category: "experience", content: "建议", imageDataUrl: "data:image/png;base64," + png,
  });
  expect(response.status).toBe(200);
  await vi.waitFor(() => expect(feishu.send).toHaveBeenCalledTimes(1));
  expect(webhook).not.toHaveBeenCalled();
  expect(feishu.upload).toHaveBeenCalledWith({ data: { image_type: "message", image: Buffer.from(png, "base64") } });
  const payload = feishu.send.mock.calls[0][0]!;
  expect(payload).toMatchObject({ params: { receive_id_type: "chat_id" }, data: { receive_id: "chat", msg_type: "interactive" } });
  const card = JSON.parse(payload.data.content);
  expect(card.header).toMatchObject({ template: "blue", title: { content: "新反馈 · 体验问题" } });
  const feedbackValue = { feedbackId: response.data.id, ...(outcome === "uploaded" && { imageKey: "img_key" }) };
  expect(card.elements.at(-1)).toMatchObject({ tag: "action", actions: [
    { type: "primary", text: { content: "判定有效" }, value: { ...feedbackValue, action: "adopt" } },
    { type: "default", text: { content: "忽略" }, value: { ...feedbackValue, action: "dismiss" } },
    { url: config.adminPublicUrl },
  ] });
  if (outcome === "uploaded") {
    expect(card.elements).toContainEqual({ tag: "img", img_key: "img_key", alt: { tag: "plain_text", content: "用户反馈截图" } });
  } else {
    expect(card.elements).not.toContainEqual(expect.objectContaining({ tag: "img" }));
    expect(log).toHaveBeenCalled();
  }
});
