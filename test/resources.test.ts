import { createHmac } from "node:crypto";
import { describe, expect, it, vi } from "vitest";
import {
  Nateq,
  NateqConnectionError,
  NateqError,
  NateqServerError,
  NateqSignatureVerificationError,
  NateqValidationError,
  verifyWebhook,
} from "../src/index.js";

const VECTOR_SIGNATURE = "sha256=38f66ea59ad5b1d60e45a0c65b3d9dc056ebfd91a711dfeca4fc08f7a9231edc";
const KEY = "nq_test_" + "a".repeat(50);
const BASE = "https://api.example.com/api/v1";

type Step = Response | Error;

const json = (status: number, body: unknown) => new Response(JSON.stringify(body), { status });
const ok = (data: unknown, meta?: object) => json(200, { success: true, data, meta });
const fail = (status: number, code = "INTERNAL_ERROR") =>
  json(status, { success: false, error: { code, message: "Nope" } });

/** A client that plays back the given steps and records what was sent. */
function setup(steps: Step[], maxRetries = 0) {
  const calls: { method: string; url: string; headers: Record<string, string>; body: unknown }[] = [];
  const fetchImpl = vi.fn(async (url: string, init: RequestInit) => {
    calls.push({
      method: init.method ?? "GET",
      url,
      headers: init.headers as Record<string, string>,
      body: init.body,
    });
    const step = steps.shift();
    if (!step) throw new Error(`unexpected request to ${url}`);
    if (step instanceof Error) throw step;
    return step;
  });
  const nateq = new Nateq({ apiKey: KEY, baseUrl: BASE, fetch: fetchImpl as never, maxRetries });
  return { nateq, calls, body: (i = calls.length - 1) => JSON.parse(String(calls[i]?.body)) };
}

const line = (call?: { method: string; url: string }) => `${call?.method} ${call?.url.replace(BASE, "")}`;

describe("contacts", () => {
  it("lists with the query names the API reads", async () => {
    const { nateq, calls } = setup([ok([{ id: "c1" }], { total: 3, page: 1, totalPages: 3 })]);
    const page = await nateq.contacts.list({
      search: "sara", doNotContact: false, hasEmail: true, tagIds: ["t1", "t2"], page: 1, pageSize: 1,
    });

    const url = new URL(calls[0]!.url);
    expect([...url.searchParams]).toEqual([
      ["search", "sara"], ["page", "1"], ["do_not_contact", "false"], ["has_email", "true"],
      ["tags[]", "t1"], ["tags[]", "t2"], ["page_size", "1"],
    ]);
    expect(page).toEqual({ items: [{ id: "c1" }], total: 3, page: 1, hasMore: true, nextPage: 2 });
  });

  it("treats a null list as empty", async () => {
    const { nateq } = setup([ok(null)]);
    expect(await nateq.contacts.list()).toEqual({ items: [], total: 0, page: 1, hasMore: false });
  });

  it("creates with an idempotency key in the header only, and does not repeat a 5xx", async () => {
    const { nateq, calls, body } = setup([ok({ id: "c1" }), fail(500)], 2);
    await nateq.contacts.create({ source: "api", email: "a@example.com", idempotencyKey: "job-1" });
    expect(line(calls[0])).toBe("POST /contacts");
    expect(body()).toEqual({ source: "api", email: "a@example.com" });
    expect(calls[0]?.headers["Idempotency-Key"]).toBe("job-1");

    await expect(nateq.contacts.create({ source: "api" })).rejects.toThrow(NateqServerError);
    expect(calls).toHaveLength(2);
  });

  it("retries an upsert with one key and uses a new key per call", async () => {
    const { nateq, calls } = setup(
      [new Error("reset"), fail(409, "IDEMPOTENCY_IN_PROGRESS"), ok({ id: "c1" }), ok({ id: "c1" })], 2,
    );
    await nateq.contacts.upsert({ email: "a@example.com" });
    await nateq.contacts.upsert({ email: "a@example.com" });

    const keys = calls.map((c) => c.headers["Idempotency-Key"]);
    expect(keys[0]).toBeTruthy();
    expect(keys[1]).toBe(keys[0]);
    expect(keys[2]).toBe(keys[0]);
    expect(keys[3]).not.toBe(keys[0]);
  });

  it("does not retry other conflicts", async () => {
    const { nateq, calls } = setup([fail(409, "CONFLICT")], 2);
    await expect(nateq.contacts.upsert({ email: "a@example.com" })).rejects.toMatchObject({ code: "CONFLICT" });
    expect(calls).toHaveLength(1);
  });

  it("checks upserts locally", async () => {
    const { nateq, calls } = setup([]);
    await expect(nateq.contacts.upsert({ name: "Sara" })).rejects.toThrow(NateqValidationError);
    await expect(nateq.contacts.upsertBatch([])).rejects.toThrow(NateqValidationError);
    await expect(nateq.contacts.upsertBatch(Array(1001).fill({ email: "a@b.c" }))).rejects.toThrow(NateqValidationError);
    expect(calls).toHaveLength(0);
  });

  it("returns per-row batch results", async () => {
    const result = {
      results: [{ index: 0, created: false, error: { code: "INVALID_EMAIL", message: "bad" } }],
      created: 0, updated: 0, failed: 1,
    };
    const { nateq, calls, body } = setup([ok(result)]);
    expect(await nateq.contacts.upsertBatch([{ email: "x" }])).toEqual(result);
    expect(line(calls[0])).toBe("POST /contacts/upsert/batch");
    expect(body()).toEqual({ contacts: [{ email: "x" }] });
  });

  it("updates with a retry, deletes without one", async () => {
    const { nateq, calls } = setup([fail(502), ok({ id: "c1" }), fail(500)], 1);
    await nateq.contacts.update("c/1", { isVip: true });
    expect(line(calls[1])).toBe("PUT /contacts/c%2F1");
    await expect(nateq.contacts.update("c1", {})).rejects.toThrow(NateqValidationError);
    await expect(nateq.contacts.delete("c1")).rejects.toThrow(NateqServerError);
    expect(line(calls[2])).toBe("DELETE /contacts/c1");
    expect(calls).toHaveLength(3);
  });
});

describe("untrusted input", () => {
  it.each([".", "..", " "])("refuses the id %j before any request", async (id) => {
    const { nateq, calls } = setup([]);
    await expect(nateq.contacts.delete(id)).rejects.toThrow(NateqValidationError);
    await expect(nateq.conversations.close(id)).rejects.toThrow(NateqValidationError);
    await expect(nateq.emails.get(id)).rejects.toThrow(NateqValidationError);
    expect(calls).toHaveLength(0);
  });

  it.each(["k\r\nX-Evil: 1", "k\n", "", "has space", "k".repeat(256)])(
    "refuses the idempotency key %j before any request",
    async (idempotencyKey) => {
      const { nateq, calls } = setup([]);
      await expect(nateq.contacts.create({ source: "api", idempotencyKey })).rejects.toThrow(NateqValidationError);
      expect(calls).toHaveLength(0);
    },
  );
});

describe("files", () => {
  const URL_ = "https://bucket.example.com/key?X-Amz-Signature=topsecret";
  const presigned = () => ok({ fileId: "f1", uploadUrl: URL_ });
  const stored = () => new Response(null, { status: 200 });
  const pdf = { data: Buffer.from("hello"), filename: "Invoice.PDF" };

  it("presigns, puts without the API key, and confirms", async () => {
    const { nateq, calls, body } = setup([presigned(), stored(), ok({})]);
    expect(await nateq.files.upload(pdf)).toEqual({
      id: "f1", filename: "Invoice.PDF", contentType: "application/pdf", fileSize: 5,
    });
    expect(body(0)).toEqual({
      filename: "Invoice.PDF", contentType: "application/pdf", fileType: "attachment", fileSize: 5,
    });
    expect(calls[1]).toMatchObject({ method: "PUT", url: URL_ });
    expect(calls[1]?.headers).toEqual({ "Content-Type": "application/pdf" });
    expect(Buffer.from(calls[1]?.body as Uint8Array).toString()).toBe("hello");
    expect(line(calls[2])).toBe("POST /files/confirm-upload");
    expect(body(2)).toEqual({ fileId: "f1" });
  });

  it("accepts a Blob", async () => {
    const { nateq, body } = setup([presigned(), stored(), ok({})]);
    await nateq.files.upload({ data: new Blob(["hey"]), filename: "a.txt" });
    expect(body(0)).toMatchObject({ contentType: "text/plain", fileSize: 3 });
  });

  it("rejects an empty file or unknown type before any request", async () => {
    const { nateq, calls } = setup([]);
    await expect(nateq.files.upload({ ...pdf, data: new Uint8Array() })).rejects.toThrow(NateqValidationError);
    await expect(nateq.files.upload({ ...pdf, filename: "a.unknown" })).rejects.toThrow(NateqValidationError);
    await expect(nateq.files.upload({ ...pdf, contentType: "a/b\r\nX-Evil: 1" })).rejects.toThrow(NateqValidationError);
    expect(calls).toHaveLength(0);
  });

  it("retries the storage put", async () => {
    const { nateq, calls } = setup(
      [presigned(), new Response(null, { status: 503 }), new Error("reset"), stored(), ok({})], 2,
    );
    await nateq.files.upload(pdf);
    expect(calls).toHaveLength(5);
  });

  it("never reveals the upload URL in storage errors", async () => {
    for (const step of [new Response(URL_, { status: 403 }), new Error(`failed for ${URL_}`)]) {
      const { nateq } = setup([presigned(), step]);
      const err = await nateq.files.upload(pdf).catch((e: unknown) => e as NateqError);
      expect(err).toBeInstanceOf(NateqError);
      expect(`${(err as Error).stack} ${String((err as Error).cause)}`).not.toContain("topsecret");
    }
  });

  it("retries confirm only while the scanner is unavailable", async () => {
    const first = setup([presigned(), stored(), fail(503, "SCAN_UNAVAILABLE"), ok({})], 2);
    await first.nateq.files.upload(pdf);
    expect(first.calls).toHaveLength(4);

    const second = setup([presigned(), stored(), fail(500)], 2);
    await expect(second.nateq.files.upload(pdf)).rejects.toThrow(NateqServerError);
    expect(second.calls).toHaveLength(3);
  });

  it("gets, links and deletes", async () => {
    const { nateq, calls } = setup([ok({ id: "f1" }), ok({ downloadUrl: "https://dl" }), ok(null)]);
    await nateq.files.get("f1");
    expect((await nateq.files.downloadUrl("f1")).downloadUrl).toBe("https://dl");
    await nateq.files.delete("f1");
    expect(calls.map(line)).toEqual(["GET /files/f1", "GET /files/f1/download", "DELETE /files/f1"]);
  });
});

describe("conversations", () => {
  it("pages towards older conversations", async () => {
    const { nateq, calls } = setup([ok([{ id: "v1" }], { hasPrevious: true, startCursor: "new", endCursor: "old" })]);
    const page = await nateq.conversations.list({ status: "open", contactId: "c1", assignedTo: "u1", teamId: "t1", limit: 1 });
    expect(line(calls[0])).toBe("GET /conversations?status=open&limit=1&contact_id=c1&assigned_to=u1&team_id=t1");
    expect(page).toEqual({ items: [{ id: "v1" }], hasMore: true, nextCursor: "old", newestCursor: "new" });
  });

  it("pages towards newer messages after a cursor", async () => {
    const { nateq, calls } = setup([ok([{ id: "m1" }], { hasNext: true, hasPrevious: true, startCursor: "a", endCursor: "b" })]);
    const page = await nateq.conversations.messages("v1", { after: "x" });
    expect(line(calls[0])).toBe("GET /conversations/v1/messages?after=x");
    expect(page).toMatchObject({ nextCursor: "b", newestCursor: "b" });
  });

  it("ends paging on the last page and refuses both cursors", async () => {
    const { nateq } = setup([ok([{ id: "m1" }], { hasNext: true, startCursor: "a", endCursor: "b" })]);
    const page = await nateq.conversations.messages("v1", { before: "x" });
    expect(page.hasMore).toBe(false);
    expect(page.nextCursor).toBeUndefined();
    await expect(nateq.conversations.messages("v1", { before: "a", after: "b" })).rejects.toThrow(NateqValidationError);
  });

  it("replies, and never repeats a reply with an unknown outcome", async () => {
    const { nateq, calls, body } = setup([ok({ id: "m1" }), fail(500), new Error("reset")], 2);
    await nateq.conversations.reply("v1", { message: "Hi", fileIds: ["f1"] });
    expect(line(calls[0])).toBe("POST /conversations/v1/messages");
    expect(body()).toEqual({ message: "Hi", fileIds: ["f1"] });

    await expect(nateq.conversations.reply("v1", { message: "Hi" })).rejects.toThrow(NateqServerError);
    await expect(nateq.conversations.reply("v1", { message: "Hi" })).rejects.toThrow(NateqConnectionError);
    await expect(nateq.conversations.reply("v1", { message: " " })).rejects.toThrow(NateqValidationError);
    expect(calls).toHaveLength(3);
  });

  it("retries a rate-limited reply", async () => {
    const { nateq, calls } = setup([fail(429), ok({ id: "m1" })], 1);
    await nateq.conversations.reply("v1", { message: "Hi" });
    expect(calls).toHaveLength(2);
  });

  it("gets, closes and reopens", async () => {
    const { nateq, calls } = setup([ok({ id: "v1" }), ok({ id: "v1" }), ok({ id: "v1" })]);
    await nateq.conversations.get("v1");
    await nateq.conversations.close("v1");
    await nateq.conversations.reopen("v1");
    expect(calls.map(line)).toEqual([
      "GET /conversations/v1", "POST /conversations/v1/close", "POST /conversations/v1/reopen",
    ]);
  });
});

describe("whatsapp", () => {
  const params = { from: "+966500000000", phoneNumber: "+966511111111", templateName: "order_update" };

  it("sends a template", async () => {
    const { nateq, calls, body } = setup([ok({ messageId: "wamid.1" })]);
    const result = await nateq.whatsapp.sendTemplate({ ...params, bodyParameters: ["Sara"], idempotencyKey: "o-1" });
    expect(result.messageId).toBe("wamid.1");
    expect(line(calls[0])).toBe("POST /templates/whatsapp/send");
    expect(calls[0]?.headers["Idempotency-Key"]).toBe("o-1");
    expect(body()).toEqual({ ...params, bodyParameters: ["Sara"] });
  });

  it("never repeats a send with an unknown outcome", async () => {
    for (const step of [fail(502, "WHATSAPP_ERROR"), new Error("reset")]) {
      const { nateq, calls } = setup([step], 2);
      await expect(nateq.whatsapp.sendTemplate({ ...params, idempotencyKey: "k" })).rejects.toThrow(NateqError);
      expect(calls).toHaveLength(1);
    }
  });

  it("checks required fields locally", async () => {
    const { nateq } = setup([]);
    await expect(nateq.whatsapp.sendTemplate({ ...params, from: "" })).rejects.toThrow(NateqValidationError);
  });
});

describe("webhooks", () => {
  it("creates once and returns the generated secret", async () => {
    const { nateq, calls } = setup([ok({ id: "w1", signingSecret: "whsec_x" }), fail(500)], 2);
    const params = { name: "CRM", url: "https://example.com/hook", events: ["a.b"] };
    expect((await nateq.webhooks.create(params)).signingSecret).toBe("whsec_x");
    await expect(nateq.webhooks.create(params)).rejects.toThrow(NateqServerError);
    await expect(nateq.webhooks.create({ ...params, events: [] })).rejects.toThrow(NateqValidationError);
    expect(calls).toHaveLength(2);
  });

  it("lists, gets, updates, tests and deletes", async () => {
    const { nateq, calls, body } = setup([ok([], { page: 1, totalPages: 2 }), ok({}), ok({}), ok({}), ok({})]);
    expect((await nateq.webhooks.list({ page: 1, pageSize: 20 })).nextPage).toBe(2);
    await nateq.webhooks.get("w1");
    await nateq.webhooks.update("w1", { status: "inactive" });
    await nateq.webhooks.test("w1", "message.received");
    await nateq.webhooks.delete("w1");
    expect(calls.map(line)).toEqual([
      "GET /webhooks?page=1&page_size=20", "GET /webhooks/w1", "PATCH /webhooks/w1",
      "POST /webhooks/w1/test", "DELETE /webhooks/w1",
    ]);
    expect(body(3)).toEqual({ event: "message.received", payload: {} });
  });
});

describe("verifyWebhook", () => {
  const SECRET = "whsec_test_secret";
  const BODY =
    '{"event":"message.received","timestamp":"2026-12-23T10:00:00Z","organization_id":"org-1","data":{"text":"مرحبا"},"metadata":{"delivery_id":"d-1","attempt":1,"version":"1.0"}}';
  const now = Math.floor(Date.now() / 1000);
  const sign = (body: string, ts: number | string, secret = SECRET) =>
    "sha256=" + createHmac("sha256", secret).update(`${ts}.${body}`).digest("hex");
  const headers = (ts: number | string, signature: string) => ({
    "X-Webhook-Timestamp": String(ts),
    "X-Webhook-Signature-V2": signature,
  });

  // Fixed vector shared with the PHP SDK, so the two cannot drift apart.
  it("matches the shared vector", () => {
    const event = verifyWebhook(BODY, headers(1766484000, VECTOR_SIGNATURE), SECRET, { tolerance: Infinity });
    expect(event).toEqual({
      id: "d-1", event: "message.received", timestamp: "2026-12-23T10:00:00Z", organizationId: "org-1",
      data: { text: "مرحبا" }, metadata: { delivery_id: "d-1", attempt: 1, version: "1.0" },
    });
  });

  it("accepts bytes, Headers and list-valued headers", () => {
    const valid = headers(now, sign(BODY, now));
    expect(verifyWebhook(Buffer.from(BODY), new Headers(valid), SECRET).id).toBe("d-1");
    const lists = { "x-webhook-timestamp": [String(now)], "x-webhook-signature-v2": [sign(BODY, now)] };
    expect(verifyWebhook(BODY, lists, SECRET).id).toBe("d-1");
  });

  it.each<[string, string, Record<string, string>, string]>([
    ["changed body", BODY + " ", headers(now, sign(BODY, now)), SECRET],
    ["wrong secret", BODY, headers(now, sign(BODY, now)), "other"],
    ["empty secret", BODY, headers(now, sign(BODY, now, "")), ""],
    ["old", BODY, headers(now - 400, sign(BODY, now - 400)), SECRET],
    ["future", BODY, headers(now + 400, sign(BODY, now + 400)), SECRET],
    ["bad timestamp", BODY, headers("soon", sign(BODY, "soon")), SECRET],
    ["no headers", BODY, {}, SECRET],
    ["short signature", BODY, headers(now, "sha256=00"), SECRET],
    ["signed but not JSON", "nope", headers(now, sign("nope", now)), SECRET],
    ["body-only signature", BODY, {
      "X-Webhook-Timestamp": String(now),
      "X-Webhook-Signature": "sha256=" + createHmac("sha256", SECRET).update(BODY).digest("hex"),
    }, SECRET],
  ])("rejects: %s", (_label, body, hdrs, secret) => {
    expect(() => verifyWebhook(body, hdrs, secret)).toThrow(NateqSignatureVerificationError);
  });
});
