/** 品牌 Logo 统一素材路径（public 下唯一副本）。 */
export const BRAND_LOGO_SRC = "/assets/brand/dicta-logo.png";

/** 全对后自动进入下一句的等待时间。PRD 第 8 节。 */
export const AUTO_NEXT_SECONDS = 2;

/**
 * 拼写错因：去掉空格和连字符后，与答案相差的字母数上限。
 * 上线后按误报再调，见 PRD 第 6.2 节。
 */
export const SPELLING_MAX_DISTANCE = 2;

/** 答案少于此字母数时不判拼写，避免短词把听错误报成拼写。 */
export const SPELLING_MIN_LETTERS = 4;

/** 带版本号，以后改进度格式时换新键，避免读到旧数据。 */
export const PROGRESS_STORAGE_KEY = "ielts-cam20-progress-v1";

/** 错题本单独成键，清进度或整篇重练不会把它一起清掉。 */
export const NOTEBOOK_STORAGE_KEY = "dicta-notebook-v1";

/** 错题本跨来源关联、收藏、移除标记与独立重练记录。 */
export const NOTEBOOK_LINKS_STORAGE_KEY = "dicta-notebook-links-v1";

/** 错题本各视图的筛选、搜索、选中项与滚动位置（会话内恢复）。 */
export const NOTEBOOK_VIEW_STATE_KEY = "dicta-notebook-view-v1";

/** 错词听力练习的当前任务和逐段进度，按登录范围隔离，不进精听进度。 */
export const DIALOGUE_PRACTICE_STORAGE_KEY = "dicta-dialogue-practice-v1";

/** 轻量跟读练习进度与各句 A/B/C/D 评级，参与账号云同步。 */
export const SHADOWING_STORAGE_KEY = "dicta-shadowing-v1";

/** 真实音频磨耳朵时长（按北京时间自然日累计秒数），参与账号云同步。 */
export const LISTENING_TIME_STORAGE_KEY = "dicta-listening-time-v1";

/** 成绩页和错题本底部轻提示停留多久。 */
export const NOTEBOOK_TOAST_MS = 3200;

/** 听写提交后「已自动记下」浮层停留，然后淡出。 */
export const NOTEBOOK_AUTO_NOTE_MS = 2000;

/** 撤销这次自动记下之后，「已撤销」浮层停留。 */
export const NOTEBOOK_UNDO_NOTE_MS = 1000;

/** 琉璃 / 默认偏好。与进度分键，避免清进度时把外观一起清掉。 */
export const VISUAL_MODE_STORAGE_KEY = "dicta-visual-mode-v1";

/**
 * 是否已经在这一版里主动开过琉璃。
 * v1 会把升级前保存的琉璃当成体验过，换键后那些记录不再算数。
 */
export const VISUAL_GLASS_INTRO_KEY = "dicta-visual-glass-intro-v2";

/** 首次开启琉璃的轻提示。其他轻提示仍用 NOTEBOOK_TOAST_MS。 */
export const VISUAL_GLASS_TOAST_MS = 5000;

/** 日间 / 夜间偏好。与材质分键，切换明暗不改动效或极简。 */
export const APPEARANCE_STORAGE_KEY = "dicta-appearance-v1";

/** 中英文字体偏好。仅保存在本机浏览器，与主题与材质分键。 */
export const FONT_PREFERENCE_STORAGE_KEY = "dicta-font-preference-v1";

/** 旧路由和旧进度键没有书号时，归到这一册。 */
export const DEFAULT_BOOK_ID = "cam20";

/** 小于这个窗口时，顶部提示放大浏览器。交互稿「异常」。 */
export const MIN_WINDOW_WIDTH = 1280;
export const MIN_WINDOW_HEIGHT = 720;

/** 盲听倍速。点一下进下一档，换句时播放器记着当前档。 */
export const PLAYBACK_RATES = [0.75, 1, 1.25, 1.5] as const;

/** 一句音频画成这么多根圆头柱。 */
export const WAVEFORM_BARS = 64;

/** 首页练习记录只展示最近若干条，避免侧栏列表过长。 */
export const PRACTICE_HISTORY_LIMIT = 4;

/**
 * 真题选题方式、筛选和页码。与听写进度分键，避免把样例状态写进学习记录。
 * 换默认方式或格式时递增版本，读不到就回到按考次/按套卷。
 */
export const PAPER_BROWSE_STORAGE_KEY = "dicta-paper-browse-v2";

/** 右栏只留最近几条交卷；更早的从「全部」里看，避免侧栏把整页撑出滚动。 */
export const PAPER_HISTORY_PREVIEW = 3;

/** 真题练习的草稿与交卷记录，与听写进度和错题本分键存放。 */
export const PAPER_ACTIVITY_STORAGE_KEY = "dicta-paper-activity-v1";

/** 当前选择的考试体系（雅思 / 四级 / 六级）。 */
export const EXAM_STORAGE_KEY = "dicta-exam-v1";

/** 首页学习规划模式（帮我安排 / 自己安排）本地偏好。 */
export const PLAN_PREFERENCE_STORAGE_KEY = "dicta-plan-preference-v1";

/** 今日练习卡的当日跳过、完成与换题偏移状态（按北京时间自然日重置）。 */
export const PLAN_DAILY_STATE_STORAGE_KEY = "dicta-plan-daily-v1";

/** 学习偏好与留作模考设置（游客存本地，登录随同步快照多端同步）。 */
export const LEARNING_PREFERENCES_STORAGE_KEY = "dicta-learning-preferences-v1";

/**
 * 四六级官方统一考试日期配置（YYYY-MM-DD）。
 * 考试中心公布后人工更新；未公布时保持 null，界面展示「待官方公布后自动更新」。
 */
export const OFFICIAL_EXAM_DATES: Readonly<Record<"cet4" | "cet6", string | null>> = {
  cet4: null,
  cet6: null,
};

/** 听力搭子（小助手）透明底角色头像资源路径。 */
export const ASSISTANT_CHARACTER_ASSETS = {
  juanjuan: "/avatars/assistant/juanjuan.png",
  bobo: "/avatars/assistant/bobo.png",
} as const;

/** 四六级真题选题偏好的分键前缀，避免覆盖剑雅默认偏好。 */
export const PAPER_BROWSE_EXAM_KEY_PREFIX = "dicta-paper-browse-v2:";

/** 已登录账号在 localStorage 中的隔离前缀。 */
export const ACCOUNT_STORAGE_PREFIX = "dicta-acct:";

/** 同步元数据、脏标记、服务端版本号、冲突副本与已导入游客快照指纹。 */
export const SYNC_META_STORAGE_KEY = "dicta-sync-meta-v1";
export const SYNC_DIRTY_STORAGE_KEY = "dicta-sync-dirty-v1";
export const SYNC_REVISION_STORAGE_KEY = "dicta-sync-revision-v1";
export const SYNC_CONFLICTS_STORAGE_KEY = "dicta-sync-conflicts-v1";
export const SYNC_IMPORTED_GUEST_HASH_KEY = "dicta-sync-guest-hash-v1";
export const SYNC_WRITE_SEQ_KEY = "dicta-sync-write-seq-v1";
export const ACTIVE_ACCOUNT_HINT_KEY = "dicta-active-account-hint-v1";

/** 输入与连续修改合并同步的防抖间隔（毫秒）。 */
export const SYNC_DEBOUNCE_MS = 1200;

/** 短信登录与资料配置常量。 */
export const SMS_RESEND_SECONDS = 60;
export const SMS_CODE_MIN_LENGTH = 4;
export const SMS_CODE_MAX_LENGTH = 8;
export const NICKNAME_MAX_LENGTH = 24;

/** 当前生效的用户协议与隐私政策版本号（首次注册写入服务端）。 */
export const LEGAL_TERMS_VERSION = "2026-12-16-v1";
export const LEGAL_PRIVACY_VERSION = "2026-12-16-v1";

export const CUSTOM_AVATAR_PREFIX = "custom:";
export const CUSTOM_AVATAR_FILE_PATTERN = /^[a-f0-9]{32}\.(?:webp|png|jpg)$/;
export const AVATAR_RAW_MAX_BYTES = 5 * 1024 * 1024;
export const AVATAR_UPLOAD_MAX_BYTES = 256 * 1024;
export const AVATAR_OUTPUT_SIZE = 256;

export const PRESET_AVATARS = [
  { id: "avatar-1", src: "/avatars/clay/cat.webp", label: "小猫" },
  { id: "avatar-2", src: "/avatars/clay/dog.webp", label: "小狗" },
  { id: "avatar-3", src: "/avatars/clay/bear.webp", label: "小熊" },
  { id: "avatar-4", src: "/avatars/clay/rabbit.webp", label: "小兔" },
  { id: "avatar-5", src: "/avatars/clay/panda.webp", label: "熊猫" },
  { id: "avatar-6", src: "/avatars/clay/fox.webp", label: "小狐狸" },
  { id: "avatar-7", src: "/avatars/clay/koala.webp", label: "考拉" },
  { id: "avatar-8", src: "/avatars/clay/otter.webp", label: "水獭" },
  { id: "avatar-9", src: "/avatars/clay/penguin.webp", label: "企鹅" },
  { id: "avatar-10", src: "/avatars/clay/capybara.webp", label: "水豚" },
] as const;

export type PresetAvatarId = (typeof PRESET_AVATARS)[number]["id"];

const PRESET_AVATAR_SRC = new Map<string, string>(PRESET_AVATARS.map((item) => [item.id, item.src]));

export function resolveAvatarUrl(avatarId: string): string {
  if (avatarId.startsWith(CUSTOM_AVATAR_PREFIX)) {
    const file = avatarId.slice(CUSTOM_AVATAR_PREFIX.length);
    if (CUSTOM_AVATAR_FILE_PATTERN.test(file)) {
      return `/api/avatars/${file}`;
    }
  }
  return PRESET_AVATAR_SRC.get(avatarId) ?? PRESET_AVATARS[0].src;
}
