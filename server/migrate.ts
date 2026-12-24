import { resolve } from "node:path";
import type { DatabaseSync } from "node:sqlite";
import { pathToFileURL } from "node:url";
import { DEFAULT_POINT_POLICY, type PointPolicy } from "../src/lib/points/rules.ts";
import { openDb, immediate } from "./db.ts";
import { loadConfig } from "./config.ts";
import { backfillExistingUsersPoints } from "./points.ts";

export function runMigrations(db: DatabaseSync, policy: PointPolicy = DEFAULT_POINT_POLICY) {
  immediate(db, () => {
    db.exec("CREATE TABLE IF NOT EXISTS schema_migrations(version INTEGER PRIMARY KEY)");
    if (!db.prepare("SELECT 1 FROM schema_migrations WHERE version=1").get()) db.exec(`
      CREATE TABLE users(id TEXT PRIMARY KEY, phone TEXT NOT NULL UNIQUE, nickname TEXT NOT NULL,
        avatar_id TEXT NOT NULL, terms_version TEXT NOT NULL, privacy_version TEXT NOT NULL,
        agreed_at INTEGER NOT NULL, created_at INTEGER NOT NULL, updated_at INTEGER NOT NULL);
      CREATE TABLE sessions(id TEXT PRIMARY KEY, token_hash TEXT UNIQUE NOT NULL,
        user_id TEXT NOT NULL REFERENCES users(id), user_agent TEXT, ip TEXT, created_at INTEGER NOT NULL,
        last_seen_at INTEGER NOT NULL, expires_at INTEGER NOT NULL, revoked_at INTEGER);
      CREATE TABLE sms_challenges(id TEXT PRIMARY KEY, phone TEXT NOT NULL, ip TEXT NOT NULL,
        status TEXT NOT NULL, attempts INTEGER NOT NULL DEFAULT 0, max_attempts INTEGER NOT NULL,
        in_flight INTEGER NOT NULL DEFAULT 0,
        biz_id TEXT, expires_at INTEGER NOT NULL, consumed_at INTEGER, created_at INTEGER NOT NULL);
      CREATE INDEX challenges_phone ON sms_challenges(phone,created_at DESC);
      CREATE TABLE sms_send_events(id INTEGER PRIMARY KEY AUTOINCREMENT, phone TEXT NOT NULL,
        ip TEXT NOT NULL, day_key TEXT NOT NULL, status TEXT NOT NULL, request_id TEXT, created_at INTEGER NOT NULL);
      CREATE INDEX events_phone ON sms_send_events(phone,created_at);
      CREATE INDEX events_ip ON sms_send_events(ip,created_at);
      CREATE TABLE user_learning_data(user_id TEXT PRIMARY KEY REFERENCES users(id), revision INTEGER NOT NULL,
        payload_json TEXT NOT NULL, updated_at INTEGER NOT NULL);
      INSERT INTO schema_migrations VALUES(1);
    `);
    if (!db.prepare("SELECT 1 FROM schema_migrations WHERE version=2").get()) db.exec(`
      CREATE TABLE daily_check_ins(
        user_id TEXT NOT NULL REFERENCES users(id),
        day_key TEXT NOT NULL,
        checked_at INTEGER NOT NULL,
        PRIMARY KEY(user_id, day_key)
      );
      INSERT INTO schema_migrations VALUES(2);
    `);
    if (!db.prepare("SELECT 1 FROM schema_migrations WHERE version=3").get()) {
      db.exec(`
        CREATE TABLE point_ledger(
          id INTEGER PRIMARY KEY AUTOINCREMENT,
          user_id TEXT NOT NULL REFERENCES users(id),
          dedup_key TEXT NOT NULL UNIQUE,
          reason TEXT NOT NULL,
          milestone_id TEXT,
          label TEXT NOT NULL,
          delta INTEGER NOT NULL,
          balance_after INTEGER NOT NULL,
          day_key TEXT,
          streak_day INTEGER,
          is_backfill INTEGER NOT NULL DEFAULT 0,
          created_at INTEGER NOT NULL
        );
        CREATE INDEX point_ledger_user_id_idx ON point_ledger(user_id, id DESC);
      `);
      backfillExistingUsersPoints(db, policy);
      db.exec("INSERT INTO schema_migrations VALUES(3)");
    }
    if (!db.prepare("SELECT 1 FROM schema_migrations WHERE version=4").get()) db.exec(`
      CREATE TABLE dialogue_jobs(
        id TEXT PRIMARY KEY, user_id TEXT NOT NULL REFERENCES users(id), exam TEXT NOT NULL,
        cycle INTEGER NOT NULL, request_id TEXT NOT NULL, version INTEGER NOT NULL DEFAULT 1,
        status TEXT NOT NULL CHECK(status IN ('reserved','generating','completed','partial','failed','released')),
        words_json TEXT NOT NULL, created_at INTEGER NOT NULL, updated_at INTEGER NOT NULL,
        UNIQUE(user_id,request_id));
      CREATE TABLE dialogue_parts(
        job_id TEXT NOT NULL REFERENCES dialogue_jobs(id), part_no INTEGER NOT NULL,
        version INTEGER NOT NULL DEFAULT 1, status TEXT NOT NULL, targets_json TEXT NOT NULL,
        script_json TEXT, attempts_json TEXT, metrics_json TEXT, failure_reason TEXT,
        retries_used INTEGER NOT NULL DEFAULT 0, updated_at INTEGER NOT NULL, PRIMARY KEY(job_id,part_no));
      CREATE TABLE dialogue_words(
        user_id TEXT NOT NULL REFERENCES users(id), exam TEXT NOT NULL, cycle INTEGER NOT NULL,
        word_key TEXT NOT NULL, reserved_job_id TEXT, last_used_seq INTEGER, updated_at INTEGER NOT NULL,
        PRIMARY KEY(user_id,exam,cycle,word_key));
      CREATE TABLE dialogue_cycles(
        user_id TEXT NOT NULL REFERENCES users(id), exam TEXT NOT NULL, current_cycle INTEGER NOT NULL DEFAULT 1,
        next_seq INTEGER NOT NULL DEFAULT 1, updated_at INTEGER NOT NULL, PRIMARY KEY(user_id,exam));
      INSERT INTO schema_migrations VALUES(4);
    `);
    if (!db.prepare("SELECT 1 FROM schema_migrations WHERE version=5").get()) db.exec(`
      ALTER TABLE dialogue_jobs ADD COLUMN plan_json TEXT;
      ALTER TABLE dialogue_jobs ADD COLUMN lease_owner TEXT;
      ALTER TABLE dialogue_jobs ADD COLUMN lease_expires_at INTEGER;
      ALTER TABLE dialogue_jobs ADD COLUMN failure_reason TEXT;
      ALTER TABLE dialogue_parts ADD COLUMN voice_json TEXT;
      ALTER TABLE dialogue_parts ADD COLUMN audio_json TEXT;
      CREATE INDEX dialogue_jobs_queue_idx ON dialogue_jobs(status, lease_expires_at, created_at);
      INSERT INTO schema_migrations VALUES(5);
    `);
    if (!db.prepare("SELECT 1 FROM schema_migrations WHERE version=6").get()) db.exec(`
      CREATE TABLE user_feedback(
        id TEXT PRIMARY KEY,
        user_id TEXT REFERENCES users(id),
        category TEXT NOT NULL CHECK(category IN ('feature','content','experience')),
        content TEXT NOT NULL,
        image_file TEXT,
        page_path TEXT,
        exam TEXT,
        visual_mode TEXT,
        appearance TEXT,
        status TEXT NOT NULL DEFAULT 'pending' CHECK(status IN ('pending','adopted','dismissed')),
        points_awarded INTEGER NOT NULL DEFAULT 0,
        reviewed_at INTEGER,
        created_at INTEGER NOT NULL
      );
      CREATE INDEX user_feedback_created_idx ON user_feedback(created_at DESC);
      CREATE INDEX user_feedback_user_idx ON user_feedback(user_id, created_at DESC);
      INSERT INTO schema_migrations VALUES(6);
    `);
    if (!db.prepare("SELECT 1 FROM schema_migrations WHERE version=7").get()) db.exec(`
      CREATE TABLE imported_materials(
        id TEXT PRIMARY KEY,
        user_id TEXT NOT NULL REFERENCES users(id),
        exam TEXT NOT NULL CHECK(exam IN ('cet4','cet6','ielts')),
        source_type TEXT NOT NULL CHECK(source_type IN ('text','image')),
        title TEXT NOT NULL,
        summary TEXT NOT NULL,
        difficulty TEXT NOT NULL,
        word_count INTEGER NOT NULL,
        duration_sec REAL NOT NULL,
        question_count INTEGER NOT NULL,
        voice TEXT NOT NULL,
        accent TEXT NOT NULL,
        day_key TEXT NOT NULL,
        created_at INTEGER NOT NULL
      );
      CREATE INDEX imported_materials_user_day_idx ON imported_materials(user_id, day_key, created_at DESC);
      CREATE TABLE import_jobs(
        id TEXT PRIMARY KEY,
        user_id TEXT NOT NULL REFERENCES users(id),
        exam TEXT NOT NULL CHECK(exam IN ('cet4','cet6','ielts')),
        source_type TEXT NOT NULL CHECK(source_type IN ('text','image')),
        request_id TEXT NOT NULL,
        day_key TEXT NOT NULL,
        word_count INTEGER NOT NULL,
        status TEXT NOT NULL CHECK(status IN ('queued','generating_audio','generating_questions','completed','failed')),
        material_id TEXT REFERENCES imported_materials(id),
        error_code TEXT,
        error_message TEXT,
        created_at INTEGER NOT NULL,
        updated_at INTEGER NOT NULL,
        UNIQUE(user_id, request_id)
      );
      CREATE INDEX import_jobs_user_status_idx ON import_jobs(user_id, status, created_at DESC);
      INSERT INTO schema_migrations VALUES(7);
    `);
    if (!db.prepare("SELECT 1 FROM schema_migrations WHERE version=8").get()) db.exec(`
      CREATE TABLE review_ai_feedback(
        id TEXT PRIMARY KEY,
        user_id TEXT REFERENCES users(id),
        turn_key TEXT NOT NULL,
        action TEXT NOT NULL CHECK(action IN ('copy','like','dislike')),
        lesson_id TEXT NOT NULL,
        question_number INTEGER NOT NULL,
        assistant TEXT NOT NULL CHECK(assistant IN ('juanjuan','bobo')),
        reply_kind TEXT NOT NULL CHECK(reply_kind IN ('guided_passage','guided_question','remote_ai','offline_search')),
        quote_text TEXT,
        user_query TEXT NOT NULL,
        assistant_answer TEXT NOT NULL,
        client_ip TEXT,
        created_at INTEGER NOT NULL,
        updated_at INTEGER NOT NULL
      );
      CREATE INDEX review_ai_feedback_created_idx ON review_ai_feedback(created_at DESC);
      CREATE INDEX review_ai_feedback_action_idx ON review_ai_feedback(action, reply_kind, created_at DESC);
      CREATE INDEX review_ai_feedback_turn_idx ON review_ai_feedback(turn_key, action);
      INSERT INTO schema_migrations VALUES(8);
    `);
    if (!db.prepare("SELECT 1 FROM schema_migrations WHERE version=9").get()) db.exec(`
      ALTER TABLE dialogue_jobs ADD COLUMN is_prefetch INTEGER NOT NULL DEFAULT 0;
      ALTER TABLE dialogue_jobs ADD COLUMN claimed_at INTEGER;
      CREATE INDEX dialogue_jobs_prefetch_idx ON dialogue_jobs(user_id, exam, is_prefetch, claimed_at, status);
      CREATE INDEX dialogue_jobs_priority_idx ON dialogue_jobs(status, is_prefetch, claimed_at, created_at);
      INSERT INTO schema_migrations VALUES(9);
    `);
    if (!db.prepare("SELECT 1 FROM schema_migrations WHERE version=10").get()) db.exec(`
      ALTER TABLE dialogue_jobs ADD COLUMN kind TEXT NOT NULL DEFAULT 'dialogue';
      CREATE INDEX dialogue_jobs_exam_kind_idx ON dialogue_jobs(user_id, exam, kind, status, created_at DESC);
      CREATE TABLE dialogue_user_prefs(
        user_id TEXT PRIMARY KEY REFERENCES users(id),
        last_exam TEXT NOT NULL DEFAULT 'ielts',
        last_kind TEXT NOT NULL DEFAULT 'dialogue',
        updated_at INTEGER NOT NULL
      );
      INSERT INTO schema_migrations VALUES(10);
    `);
  });
}
if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) {
  const config = loadConfig();
  const db = openDb(config.dbPath);
  try { runMigrations(db, config.pointsPolicy); } finally { db.close(); }
}
