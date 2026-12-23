/** Delivery status of an outbound email. */
export type OutboundEmailStatus =
  | "pending"
  | "sending"
  | "sent"
  | "delivered"
  | "bounced"
  | "failed"
  | "rejected"
  | "opened"
  | "clicked";

/**
 * Body of a send request.
 *
 * At least one of `htmlBody` / `plainTextBody` must be present. When
 * `emailAddressId` and `fromEmail` are both omitted, the organization's default
 * verified address is used.
 */
export interface SendEmailParams {
  /** Verified organization address to send from. Defaults to the org default. */
  emailAddressId?: string;
  /** Override the From address. Must be a verified organization address. */
  fromEmail?: string;
  fromName?: string;
  /** One or more recipients. Required. */
  toEmails: string[];
  ccEmails?: string[];
  bccEmails?: string[];
  replyTo?: string;
  /** Required, 1-998 characters. */
  subject: string;
  htmlBody?: string;
  plainTextBody?: string;
  /** `Message-ID` this email replies to (threading). */
  inReplyTo?: string;
  /** `References` header (threading). */
  references?: string;
  ticketId?: string;
  conversationId?: string;
  contactId?: string;
  /** IDs of previously uploaded files to attach. */
  attachmentIds?: string[];
  /** Extra custom headers. */
  headers?: Record<string, string>;
}

/** Result of a successful send. */
export interface SendEmailResult {
  id: string;
  providerMessageId?: string;
  status: OutboundEmailStatus;
  createdAt: string;
}

/** A stored outbound email, as returned by `get` and `list`. */
export interface OutboundEmail {
  id: string;
  organizationId: string;
  emailAddressId?: string;
  messageId?: string;
  providerMessageId?: string;
  fromEmail: string;
  fromName?: string;
  toEmails: string[];
  ccEmails?: string[];
  bccEmails?: string[];
  subject?: string;
  htmlBody?: string;
  plainTextBody?: string;
  status: OutboundEmailStatus;
  ticketId?: string;
  conversationId?: string;
  contactId?: string;
  sentByUserId?: string;
  isAutomatic?: boolean;
  deliveredAt?: string;
  bouncedAt?: string;
  openedAt?: string;
  openCount?: number;
  bounceReason?: string;
  createdAt: string;
  updatedAt: string;
  [key: string]: unknown;
}

/** Filters for `emails.list`. */
export interface ListEmailsParams {
  emailAddressId?: string;
  status?: OutboundEmailStatus;
  fromEmail?: string;
  /** Match against any recipient. */
  toEmail?: string;
  ticketId?: string;
  conversationId?: string;
  contactId?: string;
  sentByUserId?: string;
  isAutomatic?: boolean;
  /** Defaults to 50 server-side; capped at 100. */
  limit?: number;
  offset?: number;
}

/** A page of outbound emails. */
export interface ListEmailsResult {
  emails: OutboundEmail[];
  total: number;
  limit: number;
  offset: number;
}

/** Options accepted by every method. */
export interface RequestOpts {
  /** Cancels the request. */
  signal?: AbortSignal;
}

/** A numbered page of results. */
export interface Page<T> {
  items: T[];
  /** Results across all pages. */
  total: number;
  page: number;
  hasMore: boolean;
  /** Page number to ask for next. Absent on the last page. */
  nextPage?: number;
}

/**
 * A page of results reached by cursor.
 *
 * Paging keeps its direction: pass `nextCursor` as `before`, or as `after` if
 * that is how you asked for this page.
 */
export interface CursorPage<T> {
  items: T[];
  hasMore: boolean;
  /** Cursor for the next page in the same direction. Absent on the last page. */
  nextCursor?: string;
  /** Cursor of the newest item here. Pass it as `after` later to fetch what has arrived since. */
  newestCursor?: string;
}

export interface CursorParams {
  /** 1 to 100. */
  limit?: number;
  /** Continue towards older items. */
  before?: string;
  /** Continue towards newer items. Cannot be combined with `before`. */
  after?: string;
}

/** A contact. The API returns more fields than are listed here. */
export interface Contact {
  id: string;
  type: string;
  name?: string;
  email?: string;
  phone?: string;
  country?: string;
  language?: string;
  companyId?: string;
  position?: string;
  avatar?: string;
  externalId?: string;
  source?: string;
  isVip?: boolean;
  isAnonymous?: boolean;
  doNotContact?: boolean;
  createdAt: string;
  updatedAt: string;
  [key: string]: unknown;
}

/** Contact fields you can set. */
export interface ContactFields {
  type?: "contact" | "guest";
  name?: string;
  email?: string;
  phone?: string;
  country?: string;
  language?: string;
  companyId?: string;
  position?: string;
  avatar?: string;
  externalId?: string;
  doNotContact?: boolean;
  isPotentialClient?: boolean;
  consentBasis?: "explicit_optin" | "existing_customer" | "inbound_enquiry" | "imported_with_proof";
  /** ISO 8601 date and time. */
  consentCapturedAt?: string;
  consentSource?: string;
  consentEvidenceUrl?: string;
}

export interface CreateContactParams extends ContactFields {
  /** Where the contact came from, e.g. `website`. */
  source: string;
  tagIds?: string[];
  /**
   * Repeating a successful call with the same key within 24 hours returns the
   * first result. It does not protect a call that failed with a 5xx.
   */
  idempotencyKey?: string;
}

export interface UpdateContactParams extends ContactFields {
  source?: string;
  isVip?: boolean;
}

/** Needs at least one of `externalId`, `email` and `phone`, matched in that order. */
export interface UpsertContactParams {
  externalId?: string;
  email?: string;
  phone?: string;
  name?: string;
  country?: string;
  language?: string;
  position?: string;
  /** Merged into the contact's existing custom fields. */
  customFields?: Record<string, string>;
  /** Added to the contact's existing tags. */
  tagIds?: string[];
}

export interface UpsertContactResult {
  index: number;
  /** Absent only when a batch row failed. */
  id?: string;
  /** False when an existing contact was updated. */
  created: boolean;
  /** Set when the contact was saved but some custom fields or tags were not. */
  warning?: string;
  /** Set when a batch row was not saved. */
  error?: { code: string; message: string };
}

export interface UpsertContactBatchResult {
  /** One per contact, in the order given. */
  results: UpsertContactResult[];
  created: number;
  updated: number;
  failed: number;
}

/** `type`, `status`, `source`, `country` and `language` accept several values separated by commas. */
export interface ListContactsParams {
  search?: string;
  /** `contact` or `guest`. */
  type?: string;
  /** `identified` or `anonymous`. */
  status?: string;
  source?: string;
  country?: string;
  language?: string;
  doNotContact?: boolean;
  hasEmail?: boolean;
  hasPhone?: boolean;
  tagIds?: string[];
  page?: number;
  /** At most 100. */
  pageSize?: number;
}

/** A conversation. The API returns more fields than are listed here. */
export interface Conversation {
  id: string;
  status: string;
  channel: string;
  subject?: string;
  priority?: string;
  contactId?: string;
  contact?: Contact;
  integrationId?: string;
  isRead?: boolean;
  messageCount?: number;
  /** Set while the AI agent is paused on this conversation. */
  aiPausedAt?: string;
  lastMessageAt?: string;
  lastCustomerMessageAt?: string;
  createdAt: string;
  updatedAt: string;
  [key: string]: unknown;
}

export interface ListConversationsParams extends CursorParams {
  status?: "open" | "pending" | "snoozed" | "resolved";
  /** e.g. `whatsapp`, `instagram`, `facebook`, `live_chat`. */
  channel?: string;
  contactId?: string;
  assignedTo?: string;
  teamId?: string;
}

/** A message in a conversation. The API returns more fields than are listed here. */
export interface Message {
  id: string;
  conversationId: string;
  type: string;
  senderType: string;
  senderId?: string;
  content?: string;
  plainText?: string;
  /** A note only your team can see. Never show it to the customer. */
  isInternal: boolean;
  isRead: boolean;
  deliveredAt?: string;
  readAt?: string;
  /** Why the channel refused the message, if it did. */
  sendError?: string;
  externalId?: string;
  createdAt: string;
  updatedAt: string;
  [key: string]: unknown;
}

/** Needs `message`, `fileIds`, or both. */
export interface ReplyParams {
  /** Up to 5000 characters. */
  message?: string;
  /** IDs from `files.upload()`. */
  fileIds?: string[];
}

/** A stored file. The API returns more fields than are listed here. */
export interface StoredFile {
  id: string;
  filename: string;
  contentType: string;
  fileType: string;
  fileSize: number;
  fileUrl: string;
  thumbnailUrl?: string;
  /** `pending`, `clean` or `infected`. Absent when the file was not scanned separately. */
  scanStatus?: string;
  createdAt: string;
  updatedAt: string;
  [key: string]: unknown;
}

export interface UploadFileParams {
  /** The file's bytes, at most 10 MB. A `Buffer` works. */
  data: Uint8Array | Blob;
  filename: string;
  /** Defaults to the type for the filename's extension. */
  contentType?: string;
}

/** A finished upload. Use its `id` in `attachmentIds` or `fileIds`. */
export interface UploadedFile {
  id: string;
  filename: string;
  contentType: string;
  fileSize: number;
}

/** A temporary download link. */
export interface FileDownload {
  downloadUrl: string;
  filename: string;
  contentType: string;
  fileSize: number;
  /** Seconds until the link stops working. */
  expiresIn: number;
}

export interface SendTemplateParams {
  /** One of your connected WhatsApp numbers. */
  from: string;
  /** The recipient. */
  phoneNumber: string;
  /** The name in WhatsApp Manager. */
  templateName: string;
  /** Needed when the template exists in several languages. */
  language?: string;
  /** Values for the body variables, in order. */
  bodyParameters?: string[];
  /** Values for dynamic URL buttons. */
  buttonParameters?: { index: number; text: string }[];
  /** For authentication templates; send it without other parameters. */
  otpCode?: string;
  /** Names the contact if they have no name yet. */
  contactName?: string;
  /** Show the message on this conversation. */
  conversationId?: string;
  /**
   * Repeating a successful call with the same key within 24 hours returns the
   * first result instead of sending again. It does not protect a call that
   * failed with a 5xx.
   */
  idempotencyKey?: string;
}

export interface SendTemplateResult {
  /** The WhatsApp message id. */
  messageId: string;
}

/** A webhook subscription. The API returns more fields than are listed here. */
export interface WebhookEndpoint {
  id: string;
  name: string;
  url: string;
  events: string[];
  description?: string;
  status: string;
  timeoutSeconds: number;
  retryCount: number;
  lastSentAt?: string;
  lastSuccessAt?: string;
  lastErrorAt?: string;
  lastError?: string;
  createdAt: string;
  updatedAt: string;
  [key: string]: unknown;
}

export interface CreatedWebhookEndpoint extends WebhookEndpoint {
  /** Present when you did not pass a `secretKey`. Shown only once: store it. */
  signingSecret?: string;
}

export interface CreateWebhookParams {
  name: string;
  url: string;
  /** At least one event code. */
  events: string[];
  description?: string;
  /** Your own signing secret, 8 characters or more. The API generates one if omitted. */
  secretKey?: string;
  /** 1 to 300. */
  timeoutSeconds?: number;
  /** 0 to 10. */
  retryCount?: number;
  /** Extra headers sent with each delivery. */
  headers?: Record<string, string>;
}

export interface UpdateWebhookParams extends Partial<CreateWebhookParams> {
  status?: "active" | "inactive";
}

export interface ListWebhooksParams {
  page?: number;
  /** Defaults to 20, at most 100. */
  pageSize?: number;
}

/** A verified webhook delivery. */
export interface WebhookEvent<T = unknown> {
  /** The delivery id. The same on every retry, so use it to skip repeats. */
  id: string;
  /** The event code. */
  event: string;
  timestamp: string;
  organizationId: string;
  /** What happened. Its shape depends on the event. */
  data: T;
  metadata: Record<string, unknown>;
}
