export class HttpError extends Error {
  status: number;
  body: Record<string, unknown>;
  constructor(status: number, code: string, message: string, details = {}, extra = {}) {
    super(message);
    this.status = status;
    this.body = { error: { code, message, ...details }, ...extra };
  }
}
