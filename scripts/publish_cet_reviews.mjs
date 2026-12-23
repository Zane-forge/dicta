import fs from "node:fs";
import path from "node:path";
import { parseArgs } from "node:util";
import { isReviewLesson } from "../src/lib/papers/reviewContent.ts";

const papersRoot = path.resolve("public/content/papers");
const auxiliaryFile = /(?:^|[._-])(?:drafts?|logs?|reports?|review|pending(?:[-_]review)?|needs?[-_]review)(?:[._-]|$)|草稿|日志|报告|待复核/i;

function bankQuestions(groupId, cache) {
  if (cache.has(groupId)) return cache.get(groupId);
  const book = /^(cet[46]y\d{6})-/.exec(groupId)?.[1];
  if (!book || !/^[a-zA-Z0-9-]+$/.test(groupId)) throw new Error(`非法 groupId: ${groupId}`);
  const filename = path.join(papersRoot, book, `${groupId}.json`);
  const group = JSON.parse(fs.readFileSync(filename, "utf8"));
  const questions = new Map();
  for (const block of group.blocks) {
    for (const question of block.questions ?? []) {
      for (const number of question.numbers) questions.set(number, question);
    }
  }
  cache.set(groupId, questions);
  return questions;
}

function equal(field, actual, expected) {
  if (typeof expected !== "string" || actual.trim() !== expected.trim()) {
    throw new Error(`${field} 不一致，成品 ${JSON.stringify(actual)}，题库 ${JSON.stringify(expected)}`);
  }
}

function checkQuestion(question, bank) {
  const label = `Q${question.number}`;
  const original = bank.get(question.number);
  if (!original) throw new Error(`${label} 不在题库中`);
  if (original.answers.length !== 1) throw new Error(`${label} 题库答案: ${JSON.stringify(original.answers)}`);
  if (question.answer !== question.answer.trim()) {
    throw new Error(`${label}.answer 含首尾空格: ${JSON.stringify(question.answer)}`);
  }
  equal(`${label}.answer`, question.answer, original.answers[0]);
  for (const option of question.options) {
    if (option.key !== option.key.trim()) {
      throw new Error(`${label}.option.key 含首尾空格: ${JSON.stringify(option.key)}`);
    }
  }
  const keys = question.options.map(option => option.key).sort();
  const expected = original.options.map(option => option.key.trim()).sort();
  if (new Set(keys).size !== keys.length || JSON.stringify(keys) !== JSON.stringify(expected)) {
    throw new Error(`${label} 选项 key 不一致，成品 ${JSON.stringify(keys)}，题库 ${JSON.stringify(expected)}`);
  }
  for (const option of question.options) {
    const source = original.options.find(item => item.key.trim() === option.key);
    equal(`${label}.${option.key}.text`, option.text, source.text);
  }
}

function checkAudio(audio) {
  const file = path.resolve(papersRoot, audio);
  if (path.isAbsolute(audio) || !file.startsWith(papersRoot + path.sep)) throw new Error(`非法音频路径: ${audio}`);
  const stat = fs.statSync(file);
  if (!stat.isFile() || !stat.size) throw new Error(`音频为空或不是文件: ${audio}`);
}

function collect(source, existingDir = null) {
  const errors = [];
  const lessons = new Map();
  const mapping = new Map();
  const banks = new Map();
  const groups = new Map();
  const sourceFiles = fs.readdirSync(source, { withFileTypes: true })
    .filter(file => file.isFile() && file.name.endsWith(".json") && !auxiliaryFile.test(file.name))
    .map(file => file.name).sort();
  if (!sourceFiles.length) throw new Error(`${source} 没有成品 JSON`);

  // 先收集本次 source，再在增量模式下合入 existingDir 中未被覆盖的既有篇章
  const candidateEntries = sourceFiles.map(file => ({ dir: source, file, fromSource: true }));
  const sourceIds = new Set();

  for (const file of sourceFiles) {
    try {
      const parsed = JSON.parse(fs.readFileSync(path.join(source, file), "utf8"));
      if (typeof parsed?.id === "string" && parsed.id.trim()) sourceIds.add(parsed.id);
    } catch {
      // 交由下方统一收集报错
    }
  }

  if (existingDir && fs.existsSync(existingDir) && fs.lstatSync(existingDir).isDirectory()) {
    const existingFiles = fs.readdirSync(existingDir, { withFileTypes: true })
      .filter(file => file.isFile() && file.name.endsWith(".json") && file.name !== "manifest.json" && !auxiliaryFile.test(file.name))
      .map(file => file.name).sort();
    for (const file of existingFiles) {
      const stem = file.replace(/\.json$/, "");
      if (sourceIds.has(stem)) continue;
      candidateEntries.push({ dir: existingDir, file, fromSource: false });
    }
  }

  for (const { dir, file } of candidateEntries) {
    let id = file;
    try {
      const raw = fs.readFileSync(path.join(dir, file), "utf8");
      const lesson = JSON.parse(raw);
      id = lesson?.id ?? file;
      if (lesson && Object.hasOwn(lesson, "status")) throw new Error("含根级 status");
      const draft = Array.isArray(lesson?.questions) && lesson.questions.find(q => q && Object.hasOwn(q, "draft"));
      if (draft) throw new Error(`Q${draft.number} 含 draft`);
      if (!isReviewLesson(lesson)) throw new Error("复盘契约校验失败，请检查字段、句索引、引用、引导问答及标注原文");
      if (lessons.has(id)) throw new Error("材料 ID 重复");
      lessons.set(id, raw);

      const bank = bankQuestions(lesson.groupId, banks);
      checkAudio(lesson.audio);
      const questionNumbers = [];
      for (const q of lesson.questions) {
        const key = `${lesson.groupId}/Q${q.number}`;
        if (mapping.has(key)) throw new Error(`${key} 与 ${mapping.get(key)} 重复映射`);
        mapping.set(key, id);
        checkQuestion(q, bank);
        questionNumbers.push(q.number);
      }
      if (!groups.has(lesson.groupId)) groups.set(lesson.groupId, []);
      groups.get(lesson.groupId).push({ id, questionNumbers: questionNumbers.sort((a, b) => a - b) });
    } catch (error) {
      errors.push(`${file} [${id}]: ${error.message}`);
    }
  }
  if (errors.length) throw new Error(errors.join("\n"));
  const sorted = Object.fromEntries([...groups.keys()].sort().map(key => [
    key, groups.get(key).sort((a, b) => a.questionNumbers[0] - b.questionNumbers[0]),
  ]));
  return {
    lessons,
    manifest: { schemaVersion: 1, generatedAt: new Date().toISOString(), groups: sorted },
    questionCount: mapping.size,
  };
}

function replaceOutput(out, { lessons, manifest }) {
  fs.mkdirSync(path.dirname(out), { recursive: true });
  const stage = fs.mkdtempSync(`${out}.tmp-`);
  const backup = `${stage}.previous`;
  try {
    if (fs.existsSync(out)) {
      if (!fs.lstatSync(out).isDirectory()) throw new Error(`输出路径不是目录: ${out}`);
      // Only the top-level JSON files belong to the publisher.
      for (const item of fs.readdirSync(out, { withFileTypes: true })) {
        if (item.isDirectory() || !item.name.endsWith(".json")) {
          fs.cpSync(path.join(out, item.name), path.join(stage, item.name), { recursive: true, verbatimSymlinks: true });
        }
      }
    }
    for (const [id, raw] of lessons) fs.writeFileSync(path.join(stage, `${id}.json`), raw, { flag: "wx" });
    fs.writeFileSync(path.join(stage, "manifest.json"), JSON.stringify(manifest, null, 2) + "\n", { flag: "wx" });

    if (fs.existsSync(out)) fs.renameSync(out, backup);
    try {
      fs.renameSync(stage, out);
    } catch (error) {
      if (fs.existsSync(backup)) fs.renameSync(backup, out);
      throw error;
    }
    fs.rmSync(backup, { recursive: true, force: true });
  } finally {
    fs.rmSync(stage, { recursive: true, force: true });
  }
}

try {
  const { values } = parseArgs({ options: {
    source: { type: "string", default: "outputs/copilot-production-v1/output" },
    out: { type: "string", default: "public/content/papers/reviews/v1" },
    "dry-run": { type: "boolean", default: false },
    incremental: { type: "boolean", default: false },
    "replace-all": { type: "boolean", default: false },
  } });
  const source = path.resolve(values.source);
  const out = path.resolve(values.out);
  const release = collect(source, values.incremental ? out : null);

  if (!values["replace-all"] && fs.existsSync(out) && fs.lstatSync(out).isDirectory()) {
    const existingCount = fs.readdirSync(out, { withFileTypes: true })
      .filter(item => item.isFile() && item.name.endsWith(".json") && item.name !== "manifest.json").length;
    if (!values.incremental && existingCount > release.lessons.size) {
      throw new Error(
        `安全保护：目标目录已有 ${existingCount} 篇，本次仅包含 ${release.lessons.size} 篇。` +
        `增量更新请加 --incremental；如确需全量缩减替换请显式传 --replace-all。`,
      );
    }
    const existingManifestPath = path.join(out, "manifest.json");
    if (fs.existsSync(existingManifestPath)) {
      const prev = JSON.parse(fs.readFileSync(existingManifestPath, "utf8"));
      if (prev && typeof prev.groups === "object" && prev.groups !== null) {
        const nextQuestionKeys = new Set();
        for (const [gid, entries] of Object.entries(release.manifest.groups)) {
          for (const entry of entries) {
            for (const qn of entry.questionNumbers) nextQuestionKeys.add(`${gid}/Q${qn}`);
          }
        }
        const dropped = [];
        for (const [gid, entries] of Object.entries(prev.groups)) {
          if (!Array.isArray(entries)) continue;
          for (const entry of entries) {
            for (const qn of entry?.questionNumbers ?? []) {
              const key = `${gid}/Q${qn}`;
              if (!nextQuestionKeys.has(key)) dropped.push(key);
            }
          }
        }
        if (dropped.length > 0) {
          throw new Error(
            `安全保护：本次发布会丢失已发布的 ${dropped.length} 道题（如 ${dropped.slice(0, 5).join(", ")}）。` +
            `如确需删减旧题，请显式传 --replace-all。`,
          );
        }
      }
    }
  }

  if (!values["dry-run"]) {
    if (source === out || source.startsWith(out + path.sep) || out.startsWith(source + path.sep)) {
      throw new Error("成品目录与发布目录不能重叠");
    }
    replaceOutput(out, release);
  }
  console.log(`${values["dry-run"] ? "校验通过" : "已发布"}：${Object.keys(release.manifest.groups).length} 个题组，${release.lessons.size} 篇，${release.questionCount} 题，0 报错。`);
} catch (error) {
  console.error(error.message);
  process.exitCode = 1;
}
