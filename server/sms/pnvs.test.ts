import { describe, expect, it, vi } from "vitest";
import { createRequire } from "node:module";
import { PnvsSmsGateway, verificationPassed } from "./pnvs.ts";
import { loadConfig } from "../config.ts";

const sdk = createRequire(import.meta.url)("@alicloud/dypnsapi20170525");
const credentials = {
  ALIYUN_ACCESS_KEY_ID: "test", ALIYUN_ACCESS_KEY_SECRET: "test",
  PNVS_SIGN_NAME: "test", PNVS_TEMPLATE_CODE: "test",
};
describe("PNVS", () => {
  it.each([
    [undefined,false], [{},false], [{code:"OK",success:true},false],
    [{code:"OK",success:true,model:{verifyResult:"FAIL"}},false],
    [{code:"OK",success:"true",model:{verifyResult:"PASS"}},false],
    [{code:"ERROR",success:true,model:{verifyResult:"PASS"}},false],
    [{code:"OK",success:true,model:{verifyResult:"PASS"}},true],
  ] as const)("parses %j", (body, expected) => expect(verificationPassed(body)).toBe(expected));

  it.each(Object.keys(credentials))("requires %s for both operations", async key => {
    const gateway = new PnvsSmsGateway(loadConfig({...credentials,[key]:" "}));
    for (const method of [() => gateway.send("phone","id"), () => gateway.verify("phone","id","123456")]) {
      await expect(method()).rejects.toMatchObject({status:503,body:{error:{code:"SMS_CONFIG_MISSING"}}});
    }
  });

  it.each(["", "scheme"])("sends SDK request fields with scheme %j", async scheme => {
    const gateway = new PnvsSmsGateway(loadConfig({...credentials,PNVS_SCHEME_NAME:scheme}));
    const send = vi.spyOn(sdk.default.prototype,"sendSmsVerifyCodeWithOptions").mockResolvedValue({body:{code:"OK",success:true}});
    const verify = vi.spyOn(sdk.default.prototype,"checkSmsVerifyCodeWithOptions").mockResolvedValue({body:{code:"OK",success:true}});
    try {
      await gateway.send("13800001234","id");
      expect(await gateway.verify("13800001234","id","123456")).toBe(false);
      const common = { phoneNumber:"13800001234",countryCode:"86",outId:"id",...(scheme ? {schemeName:scheme} : {}) };
      expect({...send.mock.calls[0][0] as object}).toEqual({...common,signName:"test",templateCode:"test",
        templateParam:'{"code":"##code##","min":"5"}',codeLength:6,codeType:1,validTime:300,duplicatePolicy:1,
        interval:60,returnVerifyCode:false});
      expect({...verify.mock.calls[0][0] as object}).toEqual({...common,verifyCode:"123456",caseAuthPolicy:1});
    } finally { vi.restoreAllMocks(); }
  });
});
