import { idempotency, required, type Envelope } from "./envelope.js";
import type { Transport } from "./http.js";
import type { RequestOpts, SendTemplateParams, SendTemplateResult } from "./types.js";

/** WhatsApp template messages. Reachable at `client.whatsapp`. */
export class WhatsApp {
  constructor(private readonly transport: Transport) {}

  /**
   * Sends an approved template, which can start a conversation. Needs the
   * `templates:send` scope (`templates:write` includes it).
   *
   * The message appears in the inbox, on the contact's open WhatsApp conversation or a
   * new one. To answer in an existing conversation, use `client.conversations.reply()`.
   *
   * Not repeated automatically after a timeout or 5xx, because the customer may already
   * have received it.
   */
  async sendTemplate(params: SendTemplateParams, opts: RequestOpts = {}): Promise<SendTemplateResult> {
    const { idempotencyKey, ...body } = params;
    required("from", body.from);
    required("phoneNumber", body.phoneNumber);
    required("templateName", body.templateName);
    const { data } = await this.transport.request<Envelope<SendTemplateResult>>({
      method: "POST",
      path: "/templates/whatsapp/send",
      body,
      headers: idempotency(idempotencyKey),
      signal: opts.signal,
      retryOnAmbiguousFailure: false,
    });
    return data;
  }
}
