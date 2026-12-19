import { LEGAL_PRIVACY_VERSION, LEGAL_TERMS_VERSION } from "../../config";

export type LegalDocKind = "terms" | "privacy";

export interface LegalSection {
  heading: string;
  paragraphs: readonly string[];
}

export interface LegalDocument {
  kind: LegalDocKind;
  title: string;
  version: string;
  updatedAt: string;
  sections: readonly LegalSection[];
  pendingItems: readonly string[];
}

export const LEGAL_DOCUMENTS: Record<LegalDocKind, LegalDocument> = {
  terms: {
    kind: "terms",
    title: "Dicta · 逐听 用户协议",
    version: LEGAL_TERMS_VERSION,
    updatedAt: "2026-12-16",
    sections: [
      {
        heading: "1. 服务说明",
        paragraphs: [
          "Dicta · 逐听（下称“本服务”）提供英语听力逐句精听、真题练习、错题本整理及登录后学习数据云同步功能。",
          "你可以选择不登录，以“本地游客”身份在当前浏览器中直接练习，学习记录将保存在本机浏览器存储中；也可以通过手机号与短信验证码登录，开启多设备云同步。",
        ],
      },
      {
        heading: "2. 账号注册与使用",
        paragraphs: [
          "本服务采用“手机号 + 短信验证码”方式登录；首次验证通过后系统将自动为你创建唯一账号，并记录你首次同意本协议与隐私政策的版本号及时间。",
          "请妥善保管你的手机与登录验证码，勿向他人泄露。如发现异常登录，可在“账号与安全”中退出当前会话或退出其他设备会话。",
        ],
      },
      {
        heading: "3. 学习数据与使用规范",
        paragraphs: [
          "登录后，你的精听进度、错题本、收藏、重练及真题作答草稿/交卷记录将同步至云端账号空间，仅用于为你本人提供跨设备学习续练。",
          "请勿对短信验证码接口或云同步接口实施恶意刷取、自动化攻击、越权访问或干扰服务正常运行的行为；服务端已配置频率与每日发送上限控制。",
        ],
      },
      {
        heading: "4. 服务变更与免责说明",
        paragraphs: [
          "我们将尽力保障数据存储与同步稳定性，但请勿将本服务作为重要个人资料的唯一备份手段。若因网络中断导致离线练习，待恢复联网后系统将自动尝试补传。",
        ],
      },
    ],
    pendingItems: [
      "运营主体全称（公司或个人备案主体名称）",
      "官方客服 / 投诉联系邮箱与反馈入口",
      "正式上线域名与工信部 ICP 备案号展示",
    ],
  },
  privacy: {
    kind: "privacy",
    title: "Dicta · 逐听 隐私政策",
    version: LEGAL_PRIVACY_VERSION,
    updatedAt: "2026-12-16",
    sections: [
      {
        heading: "1. 我们实际收集与处理的信息",
        paragraphs: [
          "（1）账号识别信息：当你使用短信验证码登录时，服务端会收集并校验你的中国大陆手机号，用于账号创建、唯一身份识别及界面脱敏展示（如 138****1234）。",
          "（2）账号资料信息：你可自定义昵称，选择系统预设头像（默认生成用户昵称与预设头像），或自主上传个人头像照片（浏览器将先做居中裁剪并移除拍摄位置等附带信息）；更换或切回预设头像后，服务端会删除旧的自定义头像文件，我们不要求上传身份证件。",
          "（3）协议同意记录：首次注册时，服务端记录你同意的用户协议版本、隐私政策版本与同意时间。",
          "（4）学习数据：仅在登录状态下，服务端存储与同步你的精听进度、错题本与收藏、跨来源重练记录及真题草稿/交卷记录。",
        ],
      },
      {
        heading: "2. 仅保留在本地的偏好与会话 Cookie",
        paragraphs: [
          "日间/夜间主题、琉璃/默认显示模式、中英文字体偏好、当前选择的考试体系及题型筛选偏好仅保存在你的浏览器本地，不会上传至服务器。",
          "登录成功后，服务端通过 HttpOnly 会话 Cookie（dicta_sid）维持你的登录状态，前端脚本无法直接读取该 Cookie；生产环境通过 HTTPS 传输并启用防跨站请求保护。",
        ],
      },
      {
        heading: "3. 第三方服务说明",
        paragraphs: [
          "短信验证码的发送与核验由阿里云号码认证服务（PNVS）提供技术支持，仅在登录验证流程中向该服务传入目标手机号与验证码校验参数。",
          "本服务不接入第三方广告 SDK，不采集通讯录、精确地理位置或广告标识符，也不会出售你的个人信息。",
        ],
      },
      {
        heading: "4. 你的控制权与数据隔离",
        paragraphs: [
          "你可以随时在账号面板中修改昵称与预设头像、退出当前会话或退出其他设备会话；退出后前端本地将切回游客空间，已登录账号与游客空间数据相互隔离。",
        ],
      },
    ],
    pendingItems: [
      "数据控制者（运营主体）名称及注册/联系地址",
      "个人信息保护负责人 / 隐私联系邮箱",
      "账号永久注销与云端数据彻底删除的人工/自助受理通道说明",
    ],
  },
};
