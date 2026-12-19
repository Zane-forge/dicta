# Role & Objective
你是数据工程开发工程师。唯一交付物：在 `scripts/build_content/` 下实现一套**纯 Python 3.12 标准库**的离线内容生产与校验脚本（外加单元测试），用于把按 Section 组织的英文听力转写与题库原始文件，转换成符合 `docs/architecture.md` 第 2.1 节接口的题库 JSON、分句音频切片、本地抽检审核页与问题清单。

# Success Criteria & Done Definition
- 所有代码位于 `scripts/build_content/`，**只使用 Python 3.12 标准库**（不引入第三方包，不装依赖）；外部工具仅在切分音频时按需调用 `ffmpeg`（可通过 `--ffmpeg` 指定路径，默认从 PATH 查找）。
- 提供清晰 CLI 入口：
  1. `scripts/build_content/download.py`：从指定 GitHub 仓库（默认 `TaroFlink/ielts-listening-practice`）下载原始数据到本地缓存目录（默认 `raw_data/cam20/`），支持 `--tests 1` 或 `--tests 1,2,3,4`，已存在文件自动跳过（`--force` 覆盖）。仅在本机执行时联网，本次开发测试时不联网下载真实文件。
  2. `scripts/build_content/build.py`：读取本地缓存目录，按以下规则产出到输出目录（默认 `public/content/cam20/`）与审核目录（默认 `review/`）：
     - 去掉音频开头的版权/考试介绍旁白（如 "IELTS 20. Published by Cambridge..."、"This is the IELTS listening test..."）及中间/末尾的读题说明旁白（如 "First, you have some time to look at questions..."、"Now listen carefully and answer questions..."、"That is the end of Part..."），只保留正式对话与独白；边界判定规则写入可配置常量，被过滤掉的区间记入报告供抽检。
     - 按词级时间戳（`words`）拼合自然句（句末标点 `.` `?` `!` 切分；若单句时长超过 12 秒，优先在长停顿 `>= 0.4s` 或从句连接词/逗号处断开；避免把短于 2 词的碎片孤立成句，必要时合并，但保留独立应答如 "Yes." "Sure."）。每句保留 2 位小数的 `start`/`end` 秒数，切音频时两端各留可配置缓冲（默认前 0.08s、后 0.12s，且不越界到相邻句）。
     - 定位**考点空**（`kind: "keypoint"`）：读取 `master.json` 中 `options is None`（填空类）的题目，利用 `timestamps` 窗口、`target_quote`、`target_answer` 及 `acceptable_variants` 在对应句子里精确定位原文子串，`questionNo` 填 `q_num`，`answer` 填标准答案，`accepted` 填去重且不含 `answer` 本身的其余可接受写法。若某填空题在原文中找不到原词（如被改写或转写偏差），**不强行挖空**，记录到问题清单。
     - 挑选**高频词空**（`kind: "frequent"`）：统计所有已输入 Section 原文的词频（过滤内置停用词/功能词表，不挖 `the/and/is/to/of/in/a/an/that/it/you/we/they/this/was/were/are/be/have/has/had/for/on/with/at/by/from/but/or/so/if/not` 等），结合模式规则优先提名：数字与带单位数值、日期/星期/月份、专有名词（句中大写词）、常见高频动词短语（内置精简短语表如 `take up`, `find out`, `look after`, `set up`, `carry out`, `give up`, `turn down`, `work out`, `pick up`, `come across` 等）及信息量大的实词（长度 `>= 5` 的高频词）。每句总空数（含考点）**不超过 3 个**，短语算 1 个空，空与空之间不重叠；目标约 45%–60% 的句子有空（参数可配置）。
     - 严格校验 `text[charStart:charEnd]` 与空位原文完全一致，按 `charStart` 升序排列；无空的句子 `blanks` 为 `[]`。
     - 切分每句音频到 `<out>/audio/<sectionId>/<index:03d>.mp3`；支持 `--skip-audio` 跳过切分（用于无 ffmpeg 环境先产出 JSON 和审核页）。
     - 输出 `<out>/index.json` 与 `<out>/<sectionId>.json`，字段名与类型严格遵守 `docs/architecture.md` 第 2.1 节（**接口已定死，不得改动任何字段名或结构**）。
     - 生成本地抽检审核页 `<review>/review.html`（单文件 HTML+CSS+JS，不依赖外网 CDN）和 `<review>/issues.json`：按 Section 切换，每句一行可点播音频（若分句 MP3 不存在则支持回退到原音频按 `start`–`end` 区间播放），高亮显示考点空（带题号）与高频词空，标红问题清单（未定位到的考点、低置信度词 `probability < 0.6`、超长句、疑似旁白边界），支持勾选“已抽检”并保存在浏览器 localStorage。
  3. `scripts/build_content/validate.py`：独立校验脚本，检查 `<out>/index.json` 和所有 `<sectionId>.json` 是否满足 `docs/architecture.md` 第 2.1 节及第 4 节 M1 验收标准（字段完整、类型正确、`index` 从 0 连续、`start < end`、`blanks` 不超过 3 个且按 `charStart` 升序不重叠、`text[charStart:charEnd]` 非空且匹配、`blank.id` 全书唯一、考点 `questionNo` 为整数、高频词 `questionNo` 为 `null`），支持 `--check-audio` 检查音频文件存在性。发现任何错误返回非 0 退出码并逐条打印。
- 编写完整的单元测试 `scripts/build_content/test_build_content.py`（使用标准库 `unittest`），使用构造的合成样例（模拟 TaroFlink 原始 JSON 结构，含旁白、对话短应答、超长句、填空考点、选择题、找不到原词的考点、短语挖空、低置信度词），运行 `python3 -m unittest discover -s scripts/build_content -v` 全部通过。

<instructions>
- 原始数据格式（已核实，来自 `TaroFlink/ielts-listening-practice`）：
  - `data/ielts_20_test_{T}/part_{P}_acoustics.json`：顶层键 `audio_file`, `duration_sec`, `sample_rate`, `total_words`, `words`, `segments`, `pauses`。其中 `words` 为数组，元素形如 `{"word": "fish,", "start": 141.5, "end": 142.06, "duration": 0.56, "probability": 0.98, ...}`；`segments` 为数组，元素含 `id, start, end, text, words`；`pauses` 含 `after_word, before_word, start, end, duration_ms`。
  - `data/ielts_20_test_{T}/ielts_20_test_{T}_master.json`：顶层键 `test_title, total_questions, parts_count, questions`。每个 question 含 `q_num`（1–40）, `part`（1–4）, `type`（如 `note_completion`, `multiple_choice`）, `options`（填空题为 `null`，选择题非 `null`）, `target_answer`, `acceptable_variants`（字符串数组）, `timestamps`（`{start_sec, end_sec, duration_sec}`）, `trap_analysis`（含 `target_quote`）, `topic_info`（含 `topic_title`, `opener_quote`）。
  - `IELTS 20/Test {T}/cambridge-ielts-20-academic-listening-{T}-audio-{P}.mp3`（注意仓库中部分 Test 有重复命名的 `-audio-part-{P}.mp3`，下载时以 `cambridge-ielts-20-academic-listening-{T}-audio-{P}.mp3` 为准）。
- 严格遵守 `docs/architecture.md` 第 2.1 节的数据结构：
  - `ContentIndex`: `{ book: "cam20", sections: SectionMeta[] }`
  - `SectionMeta`: `{ id, test, section, title, sentenceCount, blankCount, keyPointCount }`
  - `Section`: `{ id, test, section, title, sentences: Sentence[] }`
  - `Sentence`: `{ index, audio, start, end, text, blanks }`（`audio` 为相对 `public/content/cam20/` 的路径，如 `"audio/t1s1/000.mp3"`）
  - `Blank`: `{ id, kind, questionNo, charStart, charEnd, answer, accepted }`（`id` 格式如 `"t1s1-b001"` 全书唯一；`kind` 只能是 `"keypoint"` 或 `"frequent"`）
- 不要修改 `docs/`、`.cursor/`、`research/` 下的任何文件，只新增 `scripts/build_content/` 下的代码与测试。
- 写完后用合成样例跑一遍 `build.py --skip-audio`、`validate.py` 和全部 `unittest`，确认全部通过。
</instructions>

<uncertainty_and_ambiguity>
- 若原始音频文件名在个别 Test 中有偏差，在 `download.py` 中先查仓库文件列表或按候选命名顺序回退，并在失败时明确报错，不静默跳过。
- 若 `SectionMeta.title` 在原始数据中缺失，回退为 `f"Test {test} Section {section}"` 或从该 Part 第一条 `topic_info.topic_title` 提取冒号前主题。
</uncertainty_and_ambiguity>

<output_contract>
- 仅修改/新增 `scripts/build_content/` 下的文件。
- 最终用中文简明汇报：新增了哪些文件、CLI 用法示例、怎么测的、测试结果。
</output_contract>

<tool_and_persistence_rules>
- 不联网下载真实题库数据，不安装任何第三方包，不执行 `git commit` 或 `git push`。
- 完成后运行 `python3 -m unittest discover -s scripts/build_content -v` 确认全部通过再交回。
</tool_and_persistence_rules>
