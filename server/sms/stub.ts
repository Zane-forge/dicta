import type { SmsGateway } from "./pnvs.ts";

export class MemoryStubSmsGateway implements SmsGateway {
  configured = true;
  readonly challenges = new Map<string, string>();
  async send(phone: string, id: string) {
    this.challenges.set(id, phone);
    return { bizId: id };
  }
  async verify(phone: string, id: string, code: string) {
    return this.challenges.get(id) === phone && code === "123456";
  }
}
