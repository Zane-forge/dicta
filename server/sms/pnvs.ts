import { createRequire } from "node:module";
import type { Config } from "../config.ts";
import { HttpError } from "../errors.ts";

const req = createRequire(import.meta.url);
const dypns = req("@alicloud/dypnsapi20170525");
const { $OpenApiUtil } = req("@alicloud/openapi-core");
const { RuntimeOptions } = req("@darabonba/typescript");

export interface SmsGateway {
  configured: boolean;
  send(phone: string, challengeId: string): Promise<{ bizId?: string; requestId?: string }>;
  verify(phone: string, challengeId: string, code: string): Promise<boolean>;
}

export function requireConfigured(gateway: SmsGateway) {
  if (!gateway.configured) throw new HttpError(503, "SMS_CONFIG_MISSING", "短信服务缺少必要配置");
}
type VerifyBody = { code?: unknown; success?: unknown; model?: { verifyResult?: unknown } };
export function verificationPassed(body?: VerifyBody | null) {
  return body?.code === "OK" && body?.success === true && body?.model?.verifyResult === "PASS";
}

export class PnvsSmsGateway implements SmsGateway {
  readonly configured: boolean;
  private client?: import("@alicloud/dypnsapi20170525").default;
  private config: Config;
  constructor(config: Config) {
    this.config = config;
    this.configured = !!(config.accessKeyId && config.accessKeySecret && config.signName && config.templateCode);
    if (this.configured) {
      this.client = new dypns.default(new $OpenApiUtil.Config({
        accessKeyId: config.accessKeyId, accessKeySecret: config.accessKeySecret, endpoint: config.endpoint,
      }));
    }
  }
  private fields(phone: string, outId: string) {
    return { phoneNumber: phone, countryCode: "86", outId,
      ...(this.config.schemeName ? { schemeName: this.config.schemeName } : {}) };
  }
  async send(phone: string, challengeId: string) {
    requireConfigured(this);
    const c = this.config;
    const request = new dypns.SendSmsVerifyCodeRequest({
      ...this.fields(phone, challengeId), signName: c.signName, templateCode: c.templateCode,
      templateParam: c.templateParam, codeLength: c.codeLength, codeType: 1, validTime: c.validSeconds,
      duplicatePolicy: 1, interval: c.cooldownSeconds, returnVerifyCode: false,
    });
    const { body } = await this.client!.sendSmsVerifyCodeWithOptions(request, new RuntimeOptions());
    if (body?.code !== "OK" || body.success !== true) throw new Error("PNVS rejected send");
    return { bizId: body.model?.bizId, requestId: body.requestId ?? body.model?.requestId };
  }
  async verify(phone: string, challengeId: string, code: string) {
    requireConfigured(this);
    const request = new dypns.CheckSmsVerifyCodeRequest({
      ...this.fields(phone, challengeId), verifyCode: code, caseAuthPolicy: 1,
    });
    const { body } = await this.client!.checkSmsVerifyCodeWithOptions(request, new RuntimeOptions());
    return verificationPassed(body);
  }
}
