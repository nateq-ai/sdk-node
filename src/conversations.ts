import { checkCursors, pathId, toCursorPage, type Envelope } from "./envelope.js";
import { NateqValidationError } from "./errors.js";
import type { Transport } from "./http.js";
import type {
  Conversation,
  CursorPage,
  CursorParams,
  ListConversationsParams,
  Message,
  ReplyParams,
  RequestOpts,
} from "./types.js";

/**
 * Conversations on every channel. Reachable at `client.conversations`.
 *
 * Reading needs the `conversations:read` scope, replying `conversations:send`, and everything
 * else `conversations:write`, which includes replying.
 */
export class Conversations {
  constructor(private readonly transport: Transport) {}

  /**
   * Lists conversations, most recently active first. Returns only what the owner of
   * the API key may see in the inbox.
   */
  async list(
    params: ListConversationsParams = {},
    opts: RequestOpts = {},
  ): Promise<CursorPage<Conversation>> {
    checkCursors(params);
    const { contactId, assignedTo, teamId, ...rest } = params;
    const response = await this.transport.request<Envelope<Conversation[] | null>>({
      method: "GET",
      path: "/conversations",
      query: { ...rest, contact_id: contactId, assigned_to: assignedTo, team_id: teamId },
      signal: opts.signal,
      retryOnAmbiguousFailure: true,
    });
    return toCursorPage(response, params);
  }

  async get(id: string, opts: RequestOpts = {}): Promise<Conversation> {
    const { data } = await this.transport.request<Envelope<Conversation>>({
      method: "GET",
      path: `/conversations/${pathId(id)}`,
      signal: opts.signal,
      retryOnAmbiguousFailure: true,
    });
    return data;
  }

  /**
   * Reads messages, starting from the latest. Within a page the oldest comes first.
   * `limit` defaults to 50.
   *
   * Includes your team's internal notes. Check `isInternal` before showing a message
   * to a customer.
   */
  async messages(
    id: string,
    params: CursorParams = {},
    opts: RequestOpts = {},
  ): Promise<CursorPage<Message>> {
    checkCursors(params);
    const response = await this.transport.request<Envelope<Message[] | null>>({
      method: "GET",
      path: `/conversations/${pathId(id)}/messages`,
      query: { ...params },
      signal: opts.signal,
      retryOnAmbiguousFailure: true,
    });
    return toCursorPage(response, params);
  }

  /**
   * Sends a message in an existing conversation. To start one on WhatsApp, use
   * `client.whatsapp.sendTemplate()`.
   *
   * The message is posted as the teammate who owns the API key, and it pauses the AI
   * agent on this conversation.
   *
   * Not repeated automatically after a timeout or 5xx, because the customer may already
   * have received it. Check {@link messages} before sending again.
   */
  async reply(id: string, params: ReplyParams, opts: RequestOpts = {}): Promise<Message> {
    if (!params.message?.trim() && !params.fileIds?.length) {
      throw new NateqValidationError("Provide `message`, `fileIds`, or both.");
    }
    const { data } = await this.transport.request<Envelope<Message>>({
      method: "POST",
      path: `/conversations/${pathId(id)}/messages`,
      body: params,
      signal: opts.signal,
      retryOnAmbiguousFailure: false,
    });
    return data;
  }

  async close(id: string, opts: RequestOpts = {}): Promise<Conversation> {
    return this.act(id, "close", opts);
  }

  async reopen(id: string, opts: RequestOpts = {}): Promise<Conversation> {
    return this.act(id, "reopen", opts);
  }

  private async act(id: string, action: string, opts: RequestOpts): Promise<Conversation> {
    const { data } = await this.transport.request<Envelope<Conversation>>({
      method: "POST",
      path: `/conversations/${pathId(id)}/${action}`,
      signal: opts.signal,
      retryOnAmbiguousFailure: false,
    });
    return data;
  }
}
