import { randomUUID } from "node:crypto";
import { idempotency, pathId, requireChange, required, toPage, type Envelope } from "./envelope.js";
import { NateqValidationError } from "./errors.js";
import type { Transport } from "./http.js";
import type {
  Contact,
  CreateContactParams,
  ListContactsParams,
  Page,
  RequestOpts,
  UpdateContactParams,
  UpsertContactBatchResult,
  UpsertContactParams,
  UpsertContactResult,
} from "./types.js";

const MAX_BATCH = 1000;

/**
 * Contacts. Reachable at `client.contacts`.
 *
 * Reading needs the `contacts:read` scope, everything else `contacts:write`.
 */
export class Contacts {
  constructor(private readonly transport: Transport) {}

  /** Lists contacts, one page at a time. */
  async list(params: ListContactsParams = {}, opts: RequestOpts = {}): Promise<Page<Contact>> {
    const { doNotContact, hasEmail, hasPhone, tagIds, pageSize, ...rest } = params;
    return toPage(
      await this.transport.request<Envelope<Contact[] | null>>({
        method: "GET",
        path: "/contacts",
        query: {
          ...rest,
          do_not_contact: doNotContact,
          has_email: hasEmail,
          has_phone: hasPhone,
          "tags[]": tagIds,
          page_size: pageSize,
        },
        signal: opts.signal,
        retryOnAmbiguousFailure: true,
      }),
    );
  }

  /**
   * Creates a contact. Prefer {@link upsert} when syncing from another system: it
   * cannot create the same contact twice, and it is retried automatically.
   */
  async create(params: CreateContactParams, opts: RequestOpts = {}): Promise<Contact> {
    const { idempotencyKey, ...body } = params;
    required("source", body.source);
    const { data } = await this.transport.request<Envelope<Contact>>({
      method: "POST",
      path: "/contacts",
      body,
      headers: idempotency(idempotencyKey),
      signal: opts.signal,
      retryOnAmbiguousFailure: false,
    });
    return data;
  }

  /**
   * Creates a contact, or updates the one that matches `externalId`, then `email`,
   * then `phone`. Omitted fields are left as they are.
   */
  async upsert(params: UpsertContactParams, opts: RequestOpts = {}): Promise<UpsertContactResult> {
    if (![params.externalId, params.email, params.phone].some((key) => key?.trim())) {
      throw new NateqValidationError("Provide `externalId`, `email` or `phone` to match the contact on.");
    }
    return this.sendUpsert("/contacts/upsert", params, opts);
  }

  /**
   * Upserts 1 to 1000 contacts in order.
   *
   * A bad row does not stop the others or throw: check `failed` and each result's `error`.
   */
  async upsertBatch(
    contacts: UpsertContactParams[],
    opts: RequestOpts = {},
  ): Promise<UpsertContactBatchResult> {
    if (contacts.length === 0 || contacts.length > MAX_BATCH) {
      throw new NateqValidationError(`Provide 1 to ${MAX_BATCH} contacts.`);
    }
    return this.sendUpsert("/contacts/upsert/batch", { contacts }, opts);
  }

  /** Changes the given fields of a contact and leaves the rest as they are. */
  async update(id: string, params: UpdateContactParams, opts: RequestOpts = {}): Promise<Contact> {
    requireChange(params);
    const { data } = await this.transport.request<Envelope<Contact>>({
      method: "PUT",
      path: `/contacts/${pathId(id)}`,
      body: params,
      signal: opts.signal,
      retryOnAmbiguousFailure: true,
    });
    return data;
  }

  async delete(id: string, opts: RequestOpts = {}): Promise<void> {
    await this.transport.request({
      method: "DELETE",
      path: `/contacts/${pathId(id)}`,
      signal: opts.signal,
      retryOnAmbiguousFailure: false,
    });
  }

  /**
   * Upserts match on a key, so repeating one is harmless. The idempotency key also
   * stops a retry from running alongside a first attempt that is still in progress.
   */
  private async sendUpsert<T>(path: string, body: unknown, opts: RequestOpts): Promise<T> {
    const { data } = await this.transport.request<Envelope<T>>({
      method: "POST",
      path,
      body,
      headers: idempotency(randomUUID()),
      signal: opts.signal,
      retryOnAmbiguousFailure: true,
      retryOnCodes: ["IDEMPOTENCY_IN_PROGRESS"],
    });
    return data;
  }
}
