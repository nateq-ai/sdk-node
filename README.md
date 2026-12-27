# @nateq/sdk

[![npm](https://img.shields.io/npm/v/@nateq/sdk.svg)](https://www.npmjs.com/package/@nateq/sdk)
[![CI](https://github.com/nateq-ai/sdk-node/actions/workflows/ci.yml/badge.svg)](https://github.com/nateq-ai/sdk-node/actions/workflows/ci.yml)
[![license](https://img.shields.io/badge/license-MIT-blue.svg)](./LICENSE)

Official Node.js SDK for the [Nateq](https://nateq.io) API. Send email and WhatsApp messages, reply to customers, sync contacts, upload files and receive webhooks.

Works with any Node.js server framework — Express, Fastify, NestJS, Next.js route handlers, background workers. Zero runtime dependencies, ESM + CommonJS, fully typed.

> **Server-side only.** Your API key grants access to your whole organization. Never ship it to a browser, a mobile app, or any client bundle.

## Contents

- [Install](#install)
- [Quick start](#quick-start)
- [Authentication](#authentication) — keys, scopes, and how the SDK protects them
- [Sending email](#sending-email)
- [Reading email](#reading-email)
- [Contacts](#contacts)
- [Conversations](#conversations)
- [WhatsApp templates](#whatsapp-templates)
- [Files](#files)
- [Webhooks](#webhooks)
- [Errors](#errors)
- [Retries and duplicate sends](#retries-and-duplicate-sends)
- [Configuration](#configuration)
- [Framework usage](#framework-usage) — Express, NestJS, Next.js
- [License](#license)

## Install

```bash
npm install @nateq/sdk
```

Requires Node.js 18 or newer (it uses the built-in `fetch`).

## Quick start

```ts
import { Nateq } from "@nateq/sdk";

const nateq = new Nateq(); // reads process.env.NATEQ_API_KEY

const email = await nateq.emails.send({
  toEmails: ["customer@example.com"],
  subject: "Welcome aboard",
  htmlBody: "<p>Thanks for signing up.</p>",
});

console.log(email.id, email.status);
```

## Authentication

Create an API key in the Nateq developer portal and grant it the scopes it needs:

| Scope | Allows |
| --- | --- |
| `emails:send` | `emails.send()` |
| `emails:read` | `emails.get()`, `emails.list()` |
| `contacts:read` | `contacts.list()` |
| `contacts:write` | Creating, updating and deleting contacts |
| `conversations:read` | `conversations.list()`, `get()`, `messages()` |
| `conversations:send` | `conversations.reply()` |
| `conversations:write` | `conversations.reply()`, `close()`, `reopen()` |
| `templates:send` | `whatsapp.sendTemplate()` |
| `files:read` | `files.get()`, `files.downloadUrl()` |
| `files:write` | `files.upload()`, `files.delete()` |
| `webhooks:manage` | Everything under `webhooks`, with the read scope of each event you subscribe to |

Grant only what the key needs — a key that just sends mail should not carry `emails:read`. `templates:write` also sends templates, but it can edit and delete them too.

The SDK reads `NATEQ_API_KEY` from the environment by default, which keeps the key out of your source:

```bash
# .env — never commit this
NATEQ_API_KEY=nq_live_xxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxx
```

Or pass it explicitly, ideally from a secret manager:

```ts
const nateq = new Nateq({ apiKey: await secrets.get("nateq-api-key") });
```

Keys are environment-scoped by prefix: `nq_live_` for production, `nq_test_` for sandbox. Older keys that start with `tg_live_` or `tg_test_` keep working.

### How the SDK protects your key

- **Header only.** The key is sent as an `Authorization: Bearer` header, never in a URL, where it would be captured by server logs, proxies, and browser history.
- **HTTPS enforced.** Configuring a plaintext `http://` base URL throws rather than putting your key on the wire in cleartext. `localhost` is exempt for local development.
- **Never printed.** `console.log(nateq)`, `JSON.stringify(nateq)`, and `util.inspect` all redact the key. It is held in a private field, so it will not appear via property enumeration.
- **Never in errors.** Every error message is scrubbed of the key before it is thrown, so it cannot reach your logs through a stack trace.
- **Validated locally.** A malformed key throws immediately, without a network round-trip that would transmit it.

## Sending email

`toEmails` and `subject` are required, plus at least one of `htmlBody` / `plainTextBody`. Everything else is optional:

```ts
await nateq.emails.send({
  toEmails: ["a@example.com", "b@example.com"],
  ccEmails: ["cc@example.com"],
  bccEmails: ["bcc@example.com"],
  replyTo: "support@yourcompany.com",
  subject: "Your order shipped",
  htmlBody: "<p>Tracking: <b>ABC123</b></p>",
  plainTextBody: "Tracking: ABC123",
  fromName: "Acme Support",
  attachmentIds: [file.id], // from nateq.files.upload()
  headers: { "X-Campaign": "shipping" },
});
```

The From address defaults to your organization's default verified address. Override it with `emailAddressId` (preferred) or `fromEmail` — both must already be verified for your organization.

`send()` resolves once Nateq has **accepted** the email. Delivery happens asynchronously, so the returned `status` is usually `pending` or `sent`, not `delivered`.

### Threading and linking

Attach an email to a ticket, conversation, or contact, or thread it onto an existing message:

```ts
await nateq.emails.send({
  toEmails: ["customer@example.com"],
  subject: "Re: Invoice #42",
  htmlBody: "<p>Attached.</p>",
  ticketId: "…",
  inReplyTo: "<message-id@nateq.io>",
});
```

## Reading email

```ts
const email = await nateq.emails.get("email-id");
console.log(email.status, email.deliveredAt, email.bounceReason);

const { emails, total } = await nateq.emails.list({
  status: "bounced",
  limit: 50,
});
```

`list()` returns newest first. `limit` defaults to 50 and is capped at 100 by the API; page with `offset`.

## Contacts

Use `upsert()` to sync contacts from your own system. It matches on `externalId`, then `email`, then `phone`, and creates the contact when nothing matches:

```ts
const { id, created, warning } = await nateq.contacts.upsert({
  externalId: "crm-1042",
  email: "sara@example.com",
  name: "Sara",
  customFields: { plan: "gold" },
});
```

Up to 1000 at a time. A bad row does not throw, so check for failures:

```ts
const batch = await nateq.contacts.upsertBatch([
  { externalId: "crm-1", email: "a@example.com" },
  { externalId: "crm-2", phone: "+966500000000" },
]);

for (const row of batch.results) {
  if (row.error) console.warn(`Row ${row.index}: ${row.error.message}`);
}
```

The rest:

```ts
const { items, total, nextPage } = await nateq.contacts.list({ search: "sara", hasEmail: true, page: 1 });

await nateq.contacts.create({ source: "website", email: "sara@example.com" });
await nateq.contacts.update(id, { isVip: true }); // changes only what you pass
await nateq.contacts.delete(id);
```

## Conversations

```ts
const page = await nateq.conversations.list({ status: "open", channel: "whatsapp", limit: 20 });

if (page.nextCursor) {
  const older = await nateq.conversations.list({ status: "open", channel: "whatsapp", before: page.nextCursor });
}
```

You see only what the owner of the API key may see in the inbox.

Read messages. The first page holds the latest ones, oldest first within the page:

```ts
const { items, newestCursor } = await nateq.conversations.messages(id);
const visible = items.filter((message) => !message.isInternal);

// Later: only what has arrived since.
if (newestCursor) await nateq.conversations.messages(id, { after: newestCursor });
```

> **Messages include internal notes.** Check `isInternal` before showing them to a customer.

Reply, close and reopen:

```ts
await nateq.conversations.reply(id, { message: "Your order has shipped.", fileIds: [file.id] });
await nateq.conversations.close(id);
await nateq.conversations.reopen(id);
```

A reply is posted as the teammate who owns the API key, and **it pauses the AI agent on that conversation**. `reply()` cannot start a conversation. On WhatsApp, a template does that.

## WhatsApp templates

Send an approved template to start a conversation:

```ts
const { messageId } = await nateq.whatsapp.sendTemplate({
  from: "+966500000000", // one of your connected numbers
  phoneNumber: "+966511111111",
  templateName: "order_update", // as named in WhatsApp Manager
  language: "en",
  bodyParameters: ["Sara", "A-100"],
  contactName: "Sara",
  idempotencyKey: "order-A-100-shipped",
});
```

For an authentication template, pass `otpCode` and no other parameters.

## Files

Upload a file, then attach it to an email or a reply:

```ts
import { readFile } from "node:fs/promises";

const file = await nateq.files.upload({
  data: await readFile("invoice.pdf"), // Buffer, Uint8Array or Blob
  filename: "invoice.pdf",
});

await nateq.emails.send({
  toEmails: ["customer@example.com"],
  subject: "Your invoice",
  htmlBody: "<p>Attached.</p>",
  attachmentIds: [file.id],
});
```

Files can be up to 10 MB and are held in memory. The type comes from the filename's extension; pass `contentType` to override it.

```ts
await nateq.files.get(id);
const { downloadUrl } = await nateq.files.downloadUrl(id); // temporary, works for anyone who has it
await nateq.files.delete(id);
```

## Webhooks

```ts
const webhook = await nateq.webhooks.create({
  name: "Order system",
  url: "https://example.com/webhooks/nateq",
  events: ["ticket.created"], // event codes
});

webhook.signingSecret; // shown only once — store it now
```

There are also `list()`, `get()`, `update()`, `delete()` and `test()`.

A webhook delivers customer data, so besides `webhooks:manage` the key needs the read scope of every event it subscribes to, such as `tickets:read` for `ticket.created`. `GET /api/v1/webhooks/events` lists the `requiredScope` of each event. Events without one can only be set up in the Nateq app.

Verify every delivery before you trust it. This needs no API key, but it does need the **raw** body.

**Express** — use `express.raw()` on this route, before any `express.json()`:

```ts
import { NateqSignatureVerificationError, verifyWebhook } from "@nateq/sdk";

app.post("/webhooks/nateq", express.raw({ type: "application/json" }), async (req, res) => {
  let event;
  try {
    event = verifyWebhook(req.body, req.headers, process.env.NATEQ_WEBHOOK_SECRET!);
  } catch (err) {
    if (err instanceof NateqSignatureVerificationError) return res.sendStatus(400);
    throw err;
  }
  // The same delivery can arrive twice. event.id stays the same, so skip repeats.
  await queue.add(event.event, event, { jobId: event.id });
  res.sendStatus(204);
});
```

**Next.js** route handler:

```ts
export async function POST(request: Request) {
  const event = verifyWebhook(await request.text(), request.headers, process.env.NATEQ_WEBHOOK_SECRET!);
  // …
  return new Response(null, { status: 204 });
}
```

Deliveries more than 5 minutes old are rejected. Change that with `{ tolerance: seconds }` as the last argument.

## Errors

Every failure is an instance of `NateqError`, with a specific subclass you can branch on:

```ts
import { NateqError, NateqRateLimitError, NateqPermissionError } from "@nateq/sdk";

try {
  await nateq.emails.send({ /* … */ });
} catch (err) {
  if (err instanceof NateqRateLimitError) {
    await sleep((err.retryAfter ?? 60) * 1000);
  } else if (err instanceof NateqPermissionError) {
    // key is missing the emails:send scope
    console.error(err.code, err.details);
  } else if (err instanceof NateqError) {
    console.error(err.status, err.message, err.requestId);
  }
  throw err;
}
```

| Class | When |
| --- | --- |
| `NateqConfigurationError` | Bad SDK setup. Thrown before any network call. |
| `NateqValidationError` | 400/422, or params rejected locally. |
| `NateqAuthenticationError` | 401 — key missing, malformed, revoked, or unknown. |
| `NateqPermissionError` | 403 — missing scope, or IP outside the key's allow-list. |
| `NateqNotFoundError` | 404. |
| `NateqRateLimitError` | 429. Carries `retryAfter`. |
| `NateqServerError` | 5xx. |
| `NateqConnectionError` | No response: DNS, TLS, socket, offline. |
| `NateqTimeoutError` | Timed out or aborted. |
| `NateqSignatureVerificationError` | A webhook delivery that must not be trusted. |

Errors carry `requestId` (from `X-Request-Id`) whenever the API supplies one — include it when contacting support.

## Retries and duplicate sends

Every call retries on 429, with exponential backoff and full jitter, honouring `Retry-After`. After a timeout, 5xx, or network error it depends on the call:

| Retried | Not retried |
| --- | --- |
| All reads | `emails.send()`, `conversations.reply()`, `whatsapp.sendTemplate()` |
| `contacts.upsert()`, `upsertBatch()` | `contacts.create()`, `webhooks.create()`, `test()` |
| `contacts.update()`, `webhooks.update()` | Deletes, `close()`, `reopen()` |

**Messages are deliberately not repeated.** One that fails *after* reaching the server may already have been delivered — replaying it would send twice. A **429** is safe because the API rejects the request before anything leaves.

`sendTemplate()` and `contacts.create()` accept an `idempotencyKey`. Repeating a call that **succeeded** with the same key returns the first result for 24 hours, so a job that runs twice sends once. It does not protect a call that failed with a 5xx: the API forgets the key, and a retry may send again.

On a timeout or 5xx from `send()`, the SDK throws rather than guessing. If you must recover, check before resending:

```ts
try {
  await nateq.emails.send(params);
} catch (err) {
  if (err instanceof NateqServerError || err instanceof NateqTimeoutError) {
    // Ambiguous: it may or may not have sent. Confirm first.
    const { emails } = await nateq.emails.list({ toEmail: params.toEmails[0], limit: 5 });
    const alreadySent = emails.some((e) => e.subject === params.subject);
    if (!alreadySent) await nateq.emails.send(params);
  }
}
```

## Configuration

```ts
const nateq = new Nateq({
  apiKey: process.env.NATEQ_API_KEY,
  baseUrl: "https://api.nateq.io/api/v1", // or NATEQ_BASE_URL
  timeout: 30_000,                     // per attempt, ms
  maxRetries: 2,                       // 0 disables retries
  fetch: customFetch,                  // for proxies or tests
});
```

Cancel a request with an `AbortSignal`:

```ts
await nateq.emails.send(params, { signal: AbortSignal.timeout(5000) });
```

## Framework usage

The client is a plain class with no framework coupling, so it drops into anything running on Node 18+. Create one instance and share it — it is stateless and safe to reuse across requests.

**Express / Fastify** — build the client once at startup, not per request:

```ts
const nateq = new Nateq();

app.post("/signup", async (req, res, next) => {
  try {
    await nateq.emails.send({
      toEmails: [req.body.email],
      subject: "Welcome",
      htmlBody: "<p>Thanks for signing up.</p>",
    });
    res.sendStatus(202);
  } catch (err) {
    next(err);
  }
});
```

**NestJS** — provide the client through DI so services can inject it and tests can swap it:

```ts
// nateq.module.ts
import { Global, Module } from "@nestjs/common";
import { Nateq } from "@nateq/sdk";

export const NATEQ_CLIENT = "NATEQ_CLIENT";

@Global()
@Module({
  providers: [
    {
      provide: NATEQ_CLIENT,
      useFactory: () => new Nateq({ apiKey: process.env.NATEQ_API_KEY }),
    },
  ],
  exports: [NATEQ_CLIENT],
})
export class NateqModule {}
```

```ts
// mail.service.ts
import { Inject, Injectable } from "@nestjs/common";
import { Nateq } from "@nateq/sdk";

@Injectable()
export class MailService {
  constructor(@Inject(NATEQ_CLIENT) private readonly nateq: Nateq) {}

  sendWelcome(to: string) {
    return this.nateq.emails.send({
      toEmails: [to],
      subject: "Welcome",
      htmlBody: "<p>Hi there</p>",
    });
  }
}
```

In tests, override the provider with a stub — or pass a fake `fetch`:

```ts
const module = await Test.createTestingModule({ providers: [MailService] })
  .overrideProvider(NATEQ_CLIENT)
  .useValue(new Nateq({ apiKey: TEST_KEY, fetch: fakeFetch }))
  .compile();
```

**Next.js** — use it in route handlers, server actions, or any server-only module. Never import it into a client component: `NATEQ_API_KEY` must stay server-side (do not prefix it with `NEXT_PUBLIC_`).

**Module systems.** ESM and CommonJS are both supported, with correct types for `node10`, `node16`/`nodenext`, and bundler resolution — so `import` and `require` both work, whatever your `tsconfig` says.

## License

MIT
