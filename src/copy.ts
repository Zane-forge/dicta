import type { ErrorType } from "./lib/judge";

export const copy = {
  homeTitle: "Let's Start 🎧",
  brandName: "Dicta · 逐听",
  brandNameEn: "Listening & Dictation",
  navLabel: "主导航",
  navHome: "逐句精听",
  navPapers: "真题练习",
  navMistakes: "错题本",
  navStats: "统计",
  notebookTitle: "错题本",
  notebookWords: "词和短语",
  notebookSentences: "句子",
  notebookPapers: "真题",
  notebookTabLabel: "错题本分类",
  notebookFilterSourceLabel: "筛选来源",
  notebookFilterKindLabel: "筛选题型",
  notebookFilterAllSources: "全部来源",
  notebookFilterIntensive: "精听",
  notebookFilterPaper: "真题",
  notebookFilterAllKinds: "全部题型",
  notebookSearchLabel: "搜索错题本",
  notebookSearchPlaceholder: "搜索词句、教材、Test、Part 或题号",
  notebookSearchClear: "清空搜索",
  notebookNoMatch: "没有匹配的记录",
  notebookLoading: "正在加载错题内容",
  notebookEmpty: "还没有记下的内容",
  notebookEmptyWords: "还没有记下的词和短语",
  notebookEmptySentences: "还没有收藏的句子",
  notebookEmptyPapers: "还没有真题错题或收藏题",
  notebookSaved: "收藏",
  notebookAddedMark: "已加入",
  notebookAddAll: "已全部加入",
  notebookAdded: "已成功添加至错题本～",
  notebookWriteFailed: "没能写入错题本，请再试一次",
  notebookFavoriteFailed: "没能记下",
  notebookRemoved: "已移除",
  notebookUndo: "撤销",
  notebookUndone: "已撤销",
  notebookRemove: "移除",
  notebookWrote: "当时写的",
  notebookMissing: "这段内容暂时打不开",
  notebookViewOriginal: "查看原题",
  notebookBackFromPaper: "返回错题本",
  notebookPracticeWord: "听写这个词",
  notebookPracticeSentence: "盲听这句",
  notebookPracticePaper: "重做本题",
  notebookExitPractice: "返回详情",
  notebookDictationHeading: "听写练习",
  notebookBlindHeading: "盲听练习",
  notebookRedoHeading: "单题重做",
  notebookMaskedItem: "练习中已隐藏",
  notebookSubmitPractice: "提交核对",
  notebookRetryPractice: "再练一次",
  notebookRevealSentence: "揭晓原文",
  notebookHideSentence: "隐藏原文",
  notebookExcerptTag: "原题片段",
  notebookMasteredTag: "已答对",
  notebookPartialTag: "部分答对",
  notebookUnansweredTag: "未答",
  notebookWrongChoiceTag: "错选",
  notebookMissedChoiceTag: "漏选",
  notebookRedoRecordLabel: "独立重练",
  notebookOfficialRecordLabel: "真题交卷",
  notebookCorrectAnswer: "正确答案",
  notebookSaveQuestion: "收藏本题",
  notebookSavedQuestion: "已收藏本题",
  notebookSaveSentence: "收藏本句",
  notebookSavedSentence: "已收藏本句",
  notebookPracticeThisWord: "收藏该词&短语",
  notebookPracticingWord: "已收藏该词&短语",
  notebookConfirmSpellingTitle: "确认这是拼写错误并计入词条错次吗？",
  notebookConfirmSpellingYes: "确认记为拼写错词",
  notebookConfirmSpellingSaveOnly: "仅收藏不计错",
  notebookPlayClipNeutral: "播放题目片段",
  notebookBookShort: "剑雅 {number}",
  notebookPaperOrigin: "剑雅 {number} · Test {test} · Part {part} · 第 {question} 题",
  notebookIntensiveOrigin: "剑雅 {number} · Test {test} · 第 {sentence} 句",
  favorite: "收藏",
  saved: "已收藏",
  saveSentence: "收藏本句",
  visualModeLabel: "显示模式",
  visualModeRich: "琉璃",
  visualModeMinimal: "默认",
  visualModeNew: "New",
  visualModeGlassOn: "已开启琉璃模式。如遇卡顿或发热，可切回默认模式。",
  visualModeRevert: "切回默认",
  appearanceToDark: "切换到夜间模式",
  appearanceToLight: "切换到日间模式",
  fontToggleLabel: "字体设置",
  fontSectionEn: "英文字体",
  fontSectionZh: "中文字体",
  fontResetDefault: "恢复默认",
  feedbackToggleLabel: "意见反馈",
  feedbackTitle: "意见反馈",
  feedbackRewardBadge: "有效建议 +100 积分",
  feedbackCategoryLabel: "反馈分类",
  feedbackCategoryFeature: "功能建议",
  feedbackCategoryContent: "题目勘误",
  feedbackCategoryExperience: "体验问题",
  feedbackPlaceholder: "遇到问题或有好点子？支持粘贴截图…",
  feedbackAttachImage: "上传截图",
  feedbackRemoveImage: "移除截图",
  feedbackSubmit: "提交",
  feedbackSubmitting: "提交中…",
  feedbackEmptyError: "请先写下你的建议或问题",
  feedbackImageBadType: "仅支持 PNG、JPG、WebP 格式图片",
  feedbackImageTooLarge: "截图不能超过 2MB",
  feedbackSubmittedLoggedIn: "感谢反馈！系统识别为有效建议后，将自动发放 +100 积分",
  feedbackSubmittedGuest: "感谢反馈，我们已收到你的建议",
  feedbackSubmitFailed: "提交失败，请稍后重试",
  continuePractice: "继续练习",
  continue: "继续",
  allLibrary: "全部题库",
  libraryEmpty: "暂无已接入的题库",
  bookProgressCount: "{done}/{total}",
  sectionBucketCount: "{done}/{total}",
  sectionPickerTitle: "{book} · Section {section}",
  pickPractice: "选择练习",
  backToLibrary: "返回题库",
  enterPractice: "进入",
  modeDictation: "听写",
  modeBlind: "盲听",
  modeShadow: "跟读",
  bookProgress: "总体进度",
  progressDone: "已完成",
  progressActive: "进行中",
  progressNew: "未开始",
  practiceHistory: "练习记录",
  historyEmpty: "暂无练习记录",
  historyActive: "练习至 {current} / {total}",
  historyDone: "已完成 · 正确率 {accuracy}%",
  viewResult: "成绩",
  lastPracticedTo: "上次练习至 {current} / {total}",
  replay: "重听",
  previousSentence: "上一句",
  nextSentence: "下一句",
  finish: "完成",
  submit: "提交",
  pause: "暂停",
  resume: "继续",
  playbackRate: "倍速",
  blankHint: "挖空提示",
  fullTranscript: "完整原文",
  blindReveal: "句子显示",
  keyPoint: "考点",
  revealText: "点击查看原文",
  listenOnlyPlaceholder: "· · · · ·",
  retrySentence: "重做本句",
  playing: "播放中",
  correctCount: "答对",
  accuracy: "正确率",
  retryAll: "整篇重练",
  nextSection: "下一个 Section",
  fillSkipped: "去补完",
  viewResultAnyway: "直接看成绩",
  audioFailed: "音频加载失败",
  retry: "重试",
  startPlayback: "开始",
  progressReset: "进度读取失败，已从头开始",
  enlargeWindow: "请放大浏览器窗口",
  contentLoadFailed: "题库加载失败",
  practicePlaceholder: "练习页",
  resultPlaceholder: "成绩页",
  backHome: "返回",
  cancel: "取消",
  retryAllConfirm: "清空这个 Section 的进度，从第 1 句开始",
  paperByType: "按题型",
  paperByBook: "按教材",
  paperModeLabel: "选题方式",
  paperKindLabel: "题型",
  paperTestLabel: "Test",
  paperPartLabel: "Part",
  paperBookField: "册数",
  paperBook: "剑桥雅思 {number}",
  paperFillProgress: "填空进度",
  paperChoiceProgress: "选择进度",
  paperMatchingProgress: "匹配进度",
  paperMapProgress: "地图进度",
  paperBookProgress: "{book} 进度",
  paperContinueAction: "继续做题",
  paperStart: "开始",
  paperReview: "复盘",
  listeningTicket: "听力日签",
  ticketSaveFailed: "日签保存失败，请重新盖章",
  dailyCheckIn: "每日打卡",
  paperFilled: "已填 {filled} / {total}",
  paperCorrect: "答对 {correct} / {total}",
  paperFresh: "未做",
  paperComingSoon: "待开放",
  paperKindCompletion: "填空题",
  paperKindChoice: "选择题",
  paperKindMatching: "匹配题",
  paperKindMap: "地图题",
  paperAllParts: "全部 Part",
  paperPartOption: "Part {part}",
  paperQuestionRange: "第 {first}–{last} 题",
  paperTestPart: "Test {test} · Part {part}",
  paperTypeTitle: "{book} · Test {test} · Part {part}",
  paperTypeSummary: "{books} 册教材 · 共 {groups} 组",
  paperBookSummary: "本套可练 {count} 个 Part",
  paperPageLabel: "{page} / {pages}",
  paperPreviousSet: "上一套",
  paperNextSet: "下一套",
  paperLoading: "正在加载真题",
  paperLoadFailed: "真题目录加载失败",
  paperListEmpty: "暂无题组",
  paperCatalogEmpty: "暂无真题",
  paperHistoryAll: "全部",
  paperHistoryAllTitle: "全部记录",
  paperClose: "关闭",
  paperAttemptFirst: "首次",
  paperAttemptRedo: "重做",
  paperToday: "今天",
  paperYesterday: "昨天",
  paperDateUnknown: "日期未知",
  paperPendingStart: "开始做题功能待接入",
  paperPendingContinue: "继续做题功能待接入",
  paperPendingReview: "复盘功能待接入",
  paperAttemptDetail: "{when} · {pass} · {correct} / {total}",
  paperDetailLoadFailed: "真题内容加载失败",
  paperBackToCatalog: "返回真题练习",
  paperSubmit: "交卷",
  paperClearAnswers: "清空重填",
  paperClearConfirm: "清空当前已填答案，重新开始这一组？",
  paperIncompleteTitle: "还有 {count} 道题未填，确认现在交卷吗？",
  paperKeepAnswering: "继续作答",
  paperSubmitNow: "直接交卷",
  paperPlayAudio: "播放录音",
  paperPauseAudio: "暂停录音",
  paperRewind5s: "回退 5 秒",
  paperRestartAudio: "从头播放",
  paperAudioScrub: "录音进度",
  paperInstructionLead: "作答要求",
  paperBlankAria: "第 {number} 题填空",
  paperReviewAll: "全部 {count} 题",
  paperReviewWrongOnly: "仅看错题 {count}",
  paperReviewNoMistakes: "本组全对，没有错题",
  paperReviewRedo: "再做一次",
  paperReviewNextGroup: "下一组练习",
  paperReviewClipPlay: "回听片段",
  paperReviewClipStop: "停止回听",
  paperReviewAnswerLabel: "正确答案",
  paperReviewAcceptedLabel: "也可写作",
  paperReviewYoursLabel: "你的作答",
  paperReviewEmptyAnswer: "（未填）",
  paperReviewTranscriptLabel: "原文定位",
  paperReviewTrapLabel: "出题陷阱",
  paperReviewDistractorsLabel: "干扰词",
  paperAttemptMissing: "未找到这次提交记录",
  paperStartThisGroup: "开始做这一组",
  paperChoicePicked: "已选 {picked} / {total}",
  paperReviewChoiceCorrect: "正确答案",
  paperReviewChoiceMissed: "漏选",
  paperReviewChoiceWrong: "错选",
  paperMatchingBoxTitle: "选项框",
  paperMatchingAllowReuse: "可复选",
  paperMatchingAria: "第 {number} 题匹配选项",
  paperMapTitleFallback: "原题地图",
  paperMapRange: "可选字母 {first}–{last}",
  paperMapZoom: "放大查看",
  paperMapZoomClose: "关闭放大",
  paperMapAria: "第 {number} 题地图字母",
  paperMapShow: "展开地图",
  paperMapHide: "收起地图",
  examSwitchLabel: "考试选择",
  examIelts: "雅思",
  examCet4: "四级",
  examCet6: "六级",
  paperByMaterial: "按材料类型",
  paperBySession: "按考次",
  paperMaterialLabel: "材料类型",
  paperSessionField: "考次",
  paperSetLabel: "套卷",
  paperMaterialAll: "全部",
  paperMaterialNews: "短篇新闻",
  paperMaterialConversation: "长对话",
  paperMaterialPassage: "听力篇章",
  paperMaterialLecture: "讲座与报道",
  paperCetTypeSummary: "{books} 个考次 · 共 {groups} 组",
  paperCetBookSummary: "本套可练 {count} 个 Section",
  paperCetProgress: "{exam}真题进度",
  paperMaterialProgress: "{material}进度",
  paperChoiceAria: "第 {number} 题选项",
  paperReviewSpokenPrompt: "口播问题",
  paperReviewReplayPassage: "重听整篇",
  paperReviewGoIntensive: "去精听这句",
  practiceReturnToPaper: "返回原题",
  notebookPlayPassageNeutral: "播放整篇录音",
  notebookFilterAllExams: "全部考试",
  notebookFilterExamLabel: "筛选考试",
  statsTitle: "统计",
  statsRangeLabel: "统计时间范围",
  statsRange7d: "近7天",
  statsRange30d: "近30天",
  statsRangeAll: "全部",
  statsTrendTitle: "正确率趋势",
  statsTrendSubtitle: "首刷 vs 重练",
  statsTrendFirstLegend: "首刷 (首轮测试)",
  statsTrendRetryLegend: "重练 (错题回顾)",
  statsTrendVsPrev: "较上期",
  statsTrendEmpty: "当前时间范围暂无练习记录",
  statsStrengthTitle: "题型强弱",
  statsStrengthEmpty: "完成真题练习后将自动生成强弱分析",
  statsErrorTitle: "错因诊断",
  statsErrorSubtitle: "多发痛点",
  statsErrorEmpty: "当前时间范围暂无错空记录",
  statsHeatmapTitle: "活跃热力图",
  statsHeatmapStreak: "连续 {days} 天",
  statsHeatmapSummary: "本月活跃 {month} 天 · 累计 {total} 天",
  statsHeatmapCellAria: "{day}：{count} 次学习活动",
  statsAccumulationTitle: "学习积累",
  statsAccumulationIntensive: "精听篇目",
  statsAccumulationPaper: "真题练习",
  statsAccumulationStamp: "听力日签",
  statsUnitSection: "篇",
  statsUnitQuestion: "题",
  statsUnitStamp: "枚",
  statsDigestionTitle: "错题消化",
  statsDigestionBadge: "{percent}% 已消化",
  statsDigestionAction: "巩固",
  statsDigestionEmpty: "当前考试还没有错题记录",
  statsDigestionAllMastered: "当前考试的错词已全部掌握",
  statsNoValue: "--",
  accountGuestTitle: "登录 / 同步",
  accountGuestHint: "本地游客",
  accountMenuLabel: "账号菜单",
  accountPoints: "我的积分",
  accountPointsWithBalance: "我的积分 · {points}",
  accountProfileEdit: "编辑个人资料",
  accountSecurity: "账号与安全",
  accountTerms: "用户协议",
  accountPrivacy: "隐私政策",
  accountLogout: "退出登录",
  accountSyncConflicts: "处理同步冲突 ({count})",
  accountSyncSynced: "已同步",
  accountSyncSyncing: "同步中",
  accountSyncOffline: "离线待同步",
  accountSyncError: "同步异常",
  accountSyncRetry: "立即重试",
  authModalTitle: "手机号登录 / 注册",
  authModalSubtitle: "首次验证通过将自动创建账号，同步精听进度、错题本与真题记录",
  authPhoneLabel: "手机号",
  authPhonePlaceholder: "请输入 11 位中国大陆手机号",
  authCodeLabel: "短信验证码",
  authCodePlaceholder: "请输入验证码",
  authSendCode: "获取验证码",
  authSendingCode: "发送中…",
  authResendCountdown: "{seconds} 秒后重发",
  authSubmit: "登录并同步",
  authSubmitting: "验证中…",
  authContinueGuest: "暂不登录，继续练习",
  authAgreePrefix: "我已阅读并同意",
  authAgreeAnd: "和",
  authInvalidPhone: "请输入有效的 11 位中国大陆手机号",
  authInvalidCode: "请输入 4–8 位数字验证码",
  authNeedAgreement: "请先阅读并勾选同意用户协议和隐私政策",
  authCodeSentNotice: "验证码已发送，请注意查收",
  authLoginSuccess: "已登录，学习数据已开启云同步",
  authNewUserNotice: "欢迎加入逐听，已为你创建账号",
  authNewUserPointsNotice: "欢迎加入逐听，已为你创建账号并赠送 {points} 积分",
  authRegisterBonusBadge: "新用户注册得 {points} 积分",
  authSessionExpired: "登录状态已失效，请重新登录（本地缓存已保留）",
  authAccountSwitched: "检测到账号已在其他标签页切换，已同步最新状态",
  authLogoutSuccess: "已退出登录，当前为游客模式",
  authLogoutFailed: "当前无法连接服务器，退出登录失败，请联网后重试",
  syncPayloadTooLarge: "学习记录体积超过单次同步上限，请清理部分旧记录后重试",
  syncLocalWriteFailed: "本地缓存写入失败，请清理浏览器存储空间后重试",
  profileModalTitle: "编辑个人资料",
  profileNicknameLabel: "昵称",
  profileNicknamePlaceholder: "1–24 个字符",
  profileNicknameInvalid: "请输入 1–24 个有效字符作为昵称",
  profileAvatarLabel: "头像设置",
  profileAvatarUpload: "上传我的照片",
  profileAvatarProcessing: "处理中…",
  profileAvatarUploadHint: "支持 JPG / PNG / WebP（原图 ≤ 5MB），自动居中裁剪",
  profileAvatarPresetLabel: "或选系统预设（10 选 1）",
  profileAvatarBadType: "请选择 JPG、PNG 或 WebP 格式图片",
  profileAvatarFileTooLarge: "所选照片超过 5MB，请换一张小一点的图片",
  profileAvatarDecodeError: "图片读取失败，请换一张照片重试",
  profileAvatarCompressTooLarge: "图片压缩后仍超过 256KB，请换一张细节更简单的照片",
  profileSave: "保存资料",
  profileSaving: "保存中…",
  profileSaved: "个人资料已更新",
  securityModalTitle: "账号与安全",
  securityPhoneLabel: "绑定手机号",
  securityAgreementLabel: "已同意协议版本",
  securityAgreementMeta: "协议 {terms} · 隐私 {privacy}",
  securitySyncStatusLabel: "云同步状态",
  securityLogoutCurrent: "退出当前登录",
  securityLogoutOthers: "退出其他设备会话",
  securityLogoutOthersDone: "已退出其他设备（共 {count} 个会话）",
  securityLogoutOthersNone: "当前没有其他在线设备",
  legalPendingHeading: "上线前待补充项（正式对外开放前完善）",
  legalVersionMeta: "版本 {version} · 更新日期 {date}",
  legalClose: "我已知晓",
  guestImportTitle: "发现本地游客学习记录",
  guestImportDescription: "检测到当前浏览器存有 {summary}。是否合并导入到当前账号并同步到云端？导入完成前会完整保留本地原始记录。",
  guestImportConfirm: "合并导入",
  guestImportSkip: "暂不导入",
  guestImportSuccess: "已合并导入游客学习记录",
  guestImportNewerLeft: "导入期间有新增的游客记录，已保留在本地供继续导入",
  guestImportFailed: "导入同步失败，本地游客记录已完整保留，可稍后再试",
  syncConflictTitle: "跨设备同步冲突",
  syncConflictDescription: "以下内容在不同设备同时产生了冲突修改，系统已为你保留双方版本，请选择要应用到云端的版本：",
  syncConflictLocalLabel: "当前设备版本",
  syncConflictRemoteLabel: "另一设备云端版本",
  syncConflictUseLocal: "保留当前设备",
  syncConflictUseRemote: "改用云端版本",
  syncConflictResolved: "已确认版本并重新同步",
  syncConflictToast: "检测到 {count} 处跨设备记录冲突，已保留双方数据，可在账号面板中处理",
  syncSectionDictation: "精听进度 · {key}",
  syncSectionPaper: "真题草稿 · {key}",
  pointsUnit: "积分",
  pointsOpenCenterAria: "查看我的积分与明细，当前 {points} 积分",
  pointsBalanceLabel: "当前积分",
  pointsCurrentStreakLabel: "当前连签",
  pointsLongestStreakLabel: "最长连签",
  pointsDaysUnit: "{days} 天",
  pointsStreakSummary: "连签 {streak} 天",
  pointsNextMilestoneHint: "再打 {days} 天额外 +{points}",
  pointsAwardedSummary: "本次 +{points} 积分",
  pointsAwardedToast: "打卡成功，获得 +{points} 积分（{detail}）",
  pointsAwardItem: "{label} +{points}",
  pointsModalTitle: "我的积分",
  pointsModalSubtitle: "坚持每日打卡累积积分，后续可用于兑换会员权益",
  pointsTabLabel: "积分板块切换",
  pointsTabLedger: "积分明细",
  pointsTabRules: "获取规则",
  pointsLoading: "正在加载积分记录…",
  pointsLoadError: "积分记录加载失败，请重试",
  pointsLoadMore: "加载更多",
  pointsLoadingMore: "加载中…",
  pointsLedgerEmpty: "暂无积分记录，完成每日打卡即可获得积分",
  pointsBackfillTag: "历史补发",
  pointsBalanceAfter: "余额 {balance}",
  pointsRuleRegisterTitle: "新用户注册",
  pointsRuleRegisterDesc: "首次完成手机号注册自动赠送，每个账号限领 1 次",
  pointsRuleDailyTitle: "每日打卡",
  pointsRuleDailyDesc: "每天点击「今日打卡」即得基础积分，按北京时间自然日计次",
  pointsRuleMilestoneRepeat: "每连续满 {days} 天触发，同一天命中多档可叠加发放",
  pointsRuleFootnote: "连续天数按滚动连续打卡计算，断签后连签天数重新起算、已得积分永久保留；积分后续可用于兑换会员权益，具体兑换方案敬请期待。",
  closeLabel: "关闭",
  dialoguePracticeTitle: "错词听力练习",
  dialoguePracticeSubtitle: "挑选我的错词，AI 生成专属练习",
  dialogueTypeLabel: "听力类型",
  dialogueKindNews: "新闻",
  dialogueKindDialogue: "对话",
  dialogueKindPassage: "篇章",
  dialogueKindLecture: "讲座",
  dialogueKindSoon: "（待开发）",
  dialogueGenerate: "用我的错词生成专属练习 ✨",
  dialogueRegenerate: "再生成一套",
  dialogueSetSwitcherLabel: "切换套题",
  dialogueOrbThinking: "遵命！小的这就去翻错题本挑 10 个难词…",
  dialogueOrbPlanning: "词挑好了，小的正在绞尽脑汁攒三段剧本…",
  dialogueOrbWriting: "初稿出炉，小的再仔细把关一遍语法和逻辑…",
  dialogueOrbWorkingFirst: "稿子妥了！小的这就催男女配音进棚录 Test 1…",
  dialogueOrbWorkingSecond: "Test 1 端上来了！小的继续马不停蹄录 Test 2…",
  dialogueOrbWorkingThird: "Test 2 也端上来了！最后一组 Test 3 马上就好…",
  dialogueOrbRetrying: "收到！小的这就单独把缺的那组补录好…",
  dialogueDoneAll: "老板请验收！3 组练习全部出炉 🎉",
  dialogueDoneFailed: "哎呀这回没成，点重试小的马上再试一次",
  dialogueStartPart: "开始练习",
  dialogueContinuePart: "继续练习",
  dialogueReplayPart: "再练一次",
  dialoguePartReady: "已就绪",
  dialoguePartDone: "已练完",
  dialoguePartInProgress: "进行中",
  dialoguePartFailed: "生成失败",
  dialoguePartSynthesizing: "配音中…",
  dialoguePreparing: "准备中",
  dialoguePartRetry: "重试",
  notebookWordsExpand: "展开",
  notebookWordsCollapse: "收起",
  notebookWordsHiddenHint: "已收起防剧透",
  notebookWordsHiddenTitle: "已收起",
  notebookWordsHiddenSubtitle: "防剧透",
  notebookWordsHiddenEmoji: "🙈",
  dialogueActionFailed: "没能完成这次操作，请再试一次",
  dialogueGradeFailed: "这一句没核对上，请再提交一次",
  dialoguePartNotReady: "这一段还在准备中",
  dialoguePartMissing: "这段练习暂时打不开",
  dialogueOpening: "正在打开",
  dialogueTooFewTitle: "错词满\u00A0\u00A010个\u00A0\u00A0就可以为您生成专属练习啦\u00A0\u00A0🎉",
  dialogueTooFewDismiss: "get ！ ✌️",
  dialogueTopUpTitle: "用练过的词补足",
  dialogueTopUpConfirm: "用旧词补足",
  dialogueCycleTitle: "这一轮已经练完",
  dialogueCycleBody: "开启新一轮后，可以再次从错词里抽词生成练习。",
  dialogueCycleConfirm: "开启新一轮",
  dialoguePendingTitle: "还有一套练习没完成",
  dialoguePendingBody: "先继续这一套。完成前不会再抽新的词。",
  dialoguePendingConfirm: "继续这一套",
  dialogueReviewTitle: "错题回顾",
  dialogueRetryPart: "整段重练",
  dialogueRetryPartConfirm: "清空这一段的作答，从第 1 句重新开始",
} as const;

export function fillTemplate(template: string, values: Record<string, string | number>): string {
  return Object.entries(values).reduce(
    (text, [key, value]) => text.replaceAll(`{${key}}`, String(value)),
    template,
  );
}

export const errorTypeLabel: Record<ErrorType, string> = {
  empty: "未作答",
  plural: "单复数",
  spelling: "拼写",
  wordCount: "漏词 / 多词",
  misheard: "听错了",
};

export function countdownNextLabel(seconds: number): string {
  return `${seconds} 秒后进入下一句`;
}

/** 1 显示成 1.0×，1.25 保留两位。 */
export function playbackRateLabel(rate: number): string {
  const rounded = Math.round(rate * 100) / 100;
  const text = Number.isInteger(rounded * 10) ? rounded.toFixed(1) : String(rounded);
  return `${text}×`;
}

export function skippedBlanksMessage(count: number): string {
  return `还有 ${count} 个空没填`;
}

export function continueBarLabel(test: number, section: number, done: number, total: number): string {
  return `继续：Test ${test} · Section ${section} · ${done}/${total}`;
}

export function testLabel(test: number): string {
  return `Test ${test}`;
}

export function sectionLabel(section: number): string {
  return `Section ${section}`;
}

export function sectionShortLabel(section: number): string {
  return `S${section}`;
}

export function sectionHeading(test: number, section: number): string {
  return `Test ${test} · Section ${section}`;
}

export function bookSectionHeading(bookTitle: string, test: number, section: number): string {
  return `${bookTitle} · ${sectionHeading(test, section)}`;
}

/** 篇目标题；无标题时退回 Section 套号-篇号。 */
export function historyPieceHeading(test: number, section: number, pieceTitle = ""): string {
  const piece = pieceTitle.trim();
  if (piece.length > 0) return piece;
  return `Section ${test}-${section}`;
}

export function sentenceLabel(index: number): string {
  return `第 ${index + 1} 句`;
}

export function dialoguePartLabel(partNo: number): string {
  return `Test ${partNo}`;
}

export function dialogueSetLabel(setNumber: number): string {
  return `第 ${setNumber} 套`;
}

export function dialogueDonePartial(readyCount: number): string {
  return `哎呀卡了一下：${readyCount}/3 组已备齐，点重试小的马上补录`;
}

export function dialoguePracticeHeading(partNo: number): string {
  return `${copy.notebookTitle} · ${dialoguePartLabel(partNo)}`;
}

export function dialogueTopUpMessage(freshAvailable: number, needed: number): string {
  return `还有 ${freshAvailable} 个没练过的错词，用 ${needed} 个较早练过的词补足这一套？`;
}

export function dialogueRetryWrongs(count: number): string {
  return `重练错题（${count}）`;
}

export function retryWrongsLabel(count: number): string {
  return `只重练错空 ${count}`;
}

export function notebookWrongCount(count: number): string {
  return `错 ${count} 次`;
}

export function notebookPieceCount(count: number): string {
  return `来自 ${count} 篇听力`;
}

export function notebookAutoNoted(count: number): string {
  return `已自动记下 ${count} 个错词`;
}

export function notebookAddLabel(count: number): string {
  return `加入错题本（${count}）`;
}

export function notebookSource(book: string, test: number, section: number, sentenceIndex: number): string {
  return `${book} · ${sectionHeading(test, section)} · ${sentenceLabel(sentenceIndex)}`;
}

export function guestImportSummary(summary: {
  dictationSections: number;
  notebookEntries: number;
  paperAttempts: number;
  paperDrafts: number;
  paperItems: number;
}): string {
  const parts: string[] = [];
  if (summary.dictationSections > 0) parts.push(`精听进度 ${summary.dictationSections} 篇`);
  if (summary.notebookEntries > 0) parts.push(`错题与收藏 ${summary.notebookEntries} 条`);
  if (summary.paperAttempts > 0) parts.push(`真题交卷 ${summary.paperAttempts} 次`);
  if (summary.paperDrafts > 0) parts.push(`真题草稿 ${summary.paperDrafts} 份`);
  if (summary.paperItems > 0) parts.push(`真题错题关联 ${summary.paperItems} 条`);
  return parts.join("、") || "本地学习记录";
}
