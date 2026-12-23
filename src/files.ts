import { pathId, required, type Envelope } from "./envelope.js";
import { NateqError, NateqValidationError } from "./errors.js";
import type { Transport } from "./http.js";
import type { FileDownload, RequestOpts, StoredFile, UploadedFile, UploadFileParams } from "./types.js";

/** The file types the API accepts. */
const CONTENT_TYPES = new Map([
  ["pdf", "application/pdf"],
  ["doc", "application/msword"],
  ["docx", "application/vnd.openxmlformats-officedocument.wordprocessingml.document"],
  ["xls", "application/vnd.ms-excel"],
  ["xlsx", "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet"],
  ["ppt", "application/vnd.ms-powerpoint"],
  ["pptx", "application/vnd.openxmlformats-officedocument.presentationml.presentation"],
  ["txt", "text/plain"],
  ["csv", "text/csv"],
  ["md", "text/markdown"],
  ["jpg", "image/jpeg"],
  ["jpeg", "image/jpeg"],
  ["png", "image/png"],
  ["gif", "image/gif"],
  ["webp", "image/webp"],
  ["mp3", "audio/mpeg"],
  ["wav", "audio/wav"],
  ["m4a", "audio/mp4"],
  ["aac", "audio/aac"],
  ["ogg", "audio/ogg"],
  ["mp4", "video/mp4"],
  ["mpeg", "video/mpeg"],
  ["mov", "video/quicktime"],
  ["avi", "video/x-msvideo"],
  ["webm", "video/webm"],
  ["zip", "application/zip"],
]);

/**
 * Files, for attaching to emails and messages. Reachable at `client.files`.
 *
 * Reading needs the `files:read` scope, uploading and deleting `files:write`.
 */
export class Files {
  constructor(private readonly transport: Transport) {}

  /** Uploads a file of up to 10 MB. */
  async upload(params: UploadFileParams, opts: RequestOpts = {}): Promise<UploadedFile> {
    const filename = required("filename", params.filename);
    const contents =
      params.data instanceof Uint8Array ? params.data : new Uint8Array(await params.data.arrayBuffer());
    if (contents.byteLength === 0) throw new NateqValidationError("The file is empty.");

    const extension = filename.slice(filename.lastIndexOf(".") + 1).toLowerCase();
    const contentType = params.contentType ?? CONTENT_TYPES.get(extension);
    if (!contentType) {
      throw new NateqValidationError(`Cannot tell the type of \`${filename}\`. Pass \`contentType\`.`);
    }
    if (!/^[\x20-\x7E]+$/.test(contentType)) {
      throw new NateqValidationError("`contentType` is not valid.");
    }

    const { data: target } = await this.transport.request<
      Envelope<{ fileId?: string; uploadUrl?: string } | null>
    >({
      method: "POST",
      path: "/files/presigned-upload",
      body: { filename, contentType, fileType: "attachment", fileSize: contents.byteLength },
      signal: opts.signal,
      retryOnAmbiguousFailure: false,
    });
    if (!target?.fileId || !target.uploadUrl) {
      throw new NateqError("The API did not return an upload target.");
    }

    await this.transport.putToStorage(target.uploadUrl, contents, contentType, opts.signal);

    // Confirming counts the file towards your storage, so it is repeated only when the
    // malware scanner was unavailable, which the API reports before it counts anything.
    await this.transport.request({
      method: "POST",
      path: "/files/confirm-upload",
      body: { fileId: target.fileId },
      signal: opts.signal,
      retryOnAmbiguousFailure: false,
      retryOnCodes: ["SCAN_UNAVAILABLE"],
    });

    return { id: target.fileId, filename, contentType, fileSize: contents.byteLength };
  }

  async get(id: string, opts: RequestOpts = {}): Promise<StoredFile> {
    const { data } = await this.transport.request<Envelope<StoredFile>>({
      method: "GET",
      path: `/files/${pathId(id)}`,
      signal: opts.signal,
      retryOnAmbiguousFailure: true,
    });
    return data;
  }

  /** Creates a temporary download link. Anyone who has the link can use it until it expires. */
  async downloadUrl(id: string, opts: RequestOpts = {}): Promise<FileDownload> {
    const { data } = await this.transport.request<Envelope<FileDownload>>({
      method: "GET",
      path: `/files/${pathId(id)}/download`,
      signal: opts.signal,
      retryOnAmbiguousFailure: true,
    });
    return data;
  }

  async delete(id: string, opts: RequestOpts = {}): Promise<void> {
    await this.transport.request({
      method: "DELETE",
      path: `/files/${pathId(id)}`,
      signal: opts.signal,
      retryOnAmbiguousFailure: false,
    });
  }
}
