import { createHmac, timingSafeEqual } from "node:crypto";
import { pathId, requireChange, required, toPage, type Envelope } from "./envelope.js";
import { NateqSignatureVerificationError, NateqValidationError } from "./errors.js";
import type { Transport } from "./http.js";
import type {
  CreatedWebhookEndpoint,
  CreateWebhookParams,
  ListWebhooksParams,
  Page,
  RequestOpts,
  UpdateWebhookParams,
  WebhookEndpoint,
  WebhookEvent,
} from "./types.js";

/**
 * Webhook subscriptions. Reachable at `client.webhooks`. Needs the `webhooks:manage` scope,
 * and the read scope of each event a webhook subscribes to, such as `tickets:read` for
 * `ticket.created`.
 *
 * To check a delivery you received, use {@link verifyWebhook}.
 */
export class Webhooks {
  constructor(private readonly transport: Transport) {}

  /**
   * Subscribes a URL to events.
   *
   * Without a `secretKey` the API generates one and returns it as `signingSecret` on
   * this result only. Store it: you need it to verify deliveries.
   */
  async create(params: CreateWebhookParams, opts: RequestOpts = {}): Promise<CreatedWebhookEndpoint> {
    required("name", params.name);
    required("url", params.url);
    if (!params.events?.length) {
      throw new NateqValidationError("`events` must contain at least one event.");
    }
    const { data } = await this.transport.request<Envelope<CreatedWebhookEndpoint>>({
      method: "POST",
      path: "/webhooks",
      body: params,
      signal: opts.signal,
      retryOnAmbiguousFailure: false,
    });
    return data;
  }

  async list(params: ListWebhooksParams = {}, opts: RequestOpts = {}): Promise<Page<WebhookEndpoint>> {
    return toPage(
      await this.transport.request<Envelope<WebhookEndpoint[] | null>>({
        method: "GET",
        path: "/webhooks",
        query: { page: params.page, page_size: params.pageSize },
        signal: opts.signal,
        retryOnAmbiguousFailure: true,
      }),
    );
  }

  async get(id: string, opts: RequestOpts = {}): Promise<WebhookEndpoint> {
    const { data } = await this.transport.request<Envelope<WebhookEndpoint>>({
      method: "GET",
      path: `/webhooks/${pathId(id)}`,
      signal: opts.signal,
      retryOnAmbiguousFailure: true,
    });
    return data;
  }

  /** Changes the given settings and leaves the rest. `events` and `headers` replace the old ones. */
  async update(id: string, params: UpdateWebhookParams, opts: RequestOpts = {}): Promise<WebhookEndpoint> {
    requireChange(params);
    const { data } = await this.transport.request<Envelope<WebhookEndpoint>>({
      method: "PATCH",
      path: `/webhooks/${pathId(id)}`,
      body: params,
      signal: opts.signal,
      retryOnAmbiguousFailure: true,
    });
    return data;
  }

  async delete(id: string, opts: RequestOpts = {}): Promise<void> {
    await this.transport.request({
      method: "DELETE",
      path: `/webhooks/${pathId(id)}`,
      signal: opts.signal,
      retryOnAmbiguousFailure: false,
    });
  }

  /** Sends a test delivery to the webhook's URL, with `payload` as the event's `data`. */
  async test(
    id: string,
    event: string,
    payload: Record<string, unknown> = {},
    opts: RequestOpts = {},
  ): Promise<void> {
    await this.transport.request({
      method: "POST",
      path: `/webhooks/${pathId(id)}/test`,
      body: { event: required("event", event), payload },
      signal: opts.signal,
      retryOnAmbiguousFailure: false,
    });
  }
}

/** Request headers, as Node (`req.headers`) or the Fetch API (`request.headers`) gives them. */
export type WebhookHeaders = Headers | Record<string, string | string[] | undefined>;

function readHeader(headers: WebhookHeaders, name: string): string | undefined {
  if (headers instanceof Headers) return headers.get(name) ?? undefined;
  for (const [key, value] of Object.entries(headers)) {
    if (key.toLowerCase() === name) return Array.isArray(value) ? value[0] : value;
  }
  return undefined;
}

/**
 * Proves that a webhook delivery came from Nateq and is recent, then decodes it.
 * Needs no API key.
 *
 * Pass the body exactly as it was received. A body that was parsed and encoded again
 * does not match the signature.
 *
 * A delivery can arrive more than once. Its `id` stays the same, so use that to skip repeats.
 *
 * @param secret The webhook's signing secret.
 * @param options.tolerance Seconds a delivery may be old. Defaults to 300.
 * @throws {NateqSignatureVerificationError} if the delivery must not be trusted.
 */
export function verifyWebhook<T = unknown>(
  rawBody: string | Uint8Array,
  headers: WebhookHeaders,
  secret: string,
  options: { tolerance?: number } = {},
): WebhookEvent<T> {
  // An empty secret would accept anything signed with an empty key.
  if (!secret) throw new NateqSignatureVerificationError("The webhook signing secret is empty.");

  const timestamp = readHeader(headers, "x-webhook-timestamp");
  const signature = readHeader(headers, "x-webhook-signature-v2");
  if (!timestamp || !signature) {
    throw new NateqSignatureVerificationError("The webhook signature headers are missing.");
  }

  const hmac = createHmac("sha256", secret).update(`${timestamp}.`).update(rawBody);
  const expected = Buffer.from(`sha256=${hmac.digest("hex")}`);
  const actual = Buffer.from(signature);
  if (expected.length !== actual.length || !timingSafeEqual(expected, actual)) {
    throw new NateqSignatureVerificationError("The webhook signature does not match.");
  }

  const age = Math.abs(Date.now() / 1000 - Number(timestamp));
  // Negated so that a timestamp that is not a number is rejected too.
  if (!(age <= (options.tolerance ?? 300))) {
    throw new NateqSignatureVerificationError("The webhook timestamp is outside the allowed time.");
  }

  let payload: unknown;
  try {
    payload = JSON.parse(typeof rawBody === "string" ? rawBody : Buffer.from(rawBody).toString("utf8"));
  } catch {
    payload = undefined;
  }
  if (typeof payload !== "object" || payload === null) {
    throw new NateqSignatureVerificationError("The webhook body is not a JSON object.");
  }

  const body = payload as Record<string, unknown>;
  const metadata = (body["metadata"] ?? {}) as Record<string, unknown>;
  return {
    // From the signed body, not the X-Webhook-Delivery header, which is not signed.
    id: String(metadata["delivery_id"] ?? ""),
    event: String(body["event"] ?? ""),
    timestamp: String(body["timestamp"] ?? ""),
    organizationId: String(body["organization_id"] ?? ""),
    data: body["data"] as T,
    metadata,
  };
}
