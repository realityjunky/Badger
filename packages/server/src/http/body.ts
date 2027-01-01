import type { IncomingMessage } from "node:http";
import { firstHeader } from "../identity/identity.js";

export const MAX_JSON_BODY_BYTES = 16 * 1024;

function tooLarge(limit: number): { ok: false; message: string; status: 413 } {
  return {
    ok: false,
    status: 413,
    message: `The request body is limited to ${limit} bytes`,
  };
}

export type JsonBodyResult =
  { ok: true; value: unknown } | { ok: false; message: string; status?: 413 };

const JSON_CONTENT_TYPE = /^application\/json(?:\s*;|$)/iu;

/**
 * Reads a small JSON request body. The service refuses anything that is not
 * declared JSON or exceeds the limit, so no handler sees a truncated body.
 */
export async function readJsonBody(
  request: IncomingMessage,
  limit = MAX_JSON_BODY_BYTES,
): Promise<JsonBodyResult> {
  const contentType = firstHeader(request.headers, "content-type") ?? "";
  if (!JSON_CONTENT_TYPE.test(contentType)) {
    return { ok: false, message: "Content-Type must be application/json" };
  }

  const declared = firstHeader(request.headers, "content-length");
  if (declared !== null) {
    const length = Number(declared);
    if (!Number.isInteger(length) || length < 0) {
      return { ok: false, message: "Content-Length is not valid" };
    }
    if (length > limit) {
      return tooLarge(limit);
    }
  }

  const chunks: Buffer[] = [];
  let size = 0;
  for await (const chunk of request) {
    const buffer = Buffer.isBuffer(chunk)
      ? chunk
      : Buffer.from(chunk as string);
    size += buffer.length;
    if (size > limit) {
      return tooLarge(limit);
    }
    chunks.push(buffer);
  }

  try {
    return {
      ok: true,
      value: JSON.parse(Buffer.concat(chunks).toString("utf8")),
    };
  } catch {
    return { ok: false, message: "The request body is not valid JSON" };
  }
}

const MULTIPART_CONTENT_TYPE = /^multipart\/form-data(?:\s*;|$)/iu;

export interface MultipartField {
  /** The field's text when sent without a filename. */
  text: string | null;
  content: Buffer;
  filename: string | null;
  contentType: string | null;
}

export type MultipartBodyResult =
  | { ok: true; fields: Map<string, MultipartField> }
  | { ok: false; message: string; status?: 413 };

/**
 * Reads a bounded multipart/form-data body. The whole body is held to the
 * limit before it is parsed, so a field can still be refused for its own
 * smaller bound without buffering an oversized request.
 */
export async function readMultipartBody(
  request: IncomingMessage,
  limit: number,
): Promise<MultipartBodyResult> {
  const contentType = firstHeader(request.headers, "content-type") ?? "";
  if (!MULTIPART_CONTENT_TYPE.test(contentType)) {
    return { ok: false, message: "Content-Type must be multipart/form-data" };
  }
  const declared = firstHeader(request.headers, "content-length");
  if (declared !== null) {
    const length = Number(declared);
    if (!Number.isInteger(length) || length < 0) {
      return { ok: false, message: "Content-Length is not valid" };
    }
    if (length > limit) return tooLarge(limit);
  }
  const chunks: Buffer[] = [];
  let size = 0;
  for await (const chunk of request) {
    const buffer = Buffer.isBuffer(chunk)
      ? chunk
      : Buffer.from(chunk as string);
    size += buffer.length;
    if (size > limit) return tooLarge(limit);
    chunks.push(buffer);
  }
  let form: FormData;
  try {
    form = await new Response(Buffer.concat(chunks), {
      headers: { "content-type": contentType },
    }).formData();
  } catch {
    return { ok: false, message: "The multipart body is not valid" };
  }
  const fields = new Map<string, MultipartField>();
  for (const [name, value] of form.entries()) {
    if (fields.has(name))
      return {
        ok: false,
        message: `The form field ${name} appears more than once`,
      };
    if (typeof value === "string") {
      fields.set(name, {
        text: value,
        content: Buffer.from(value, "utf8"),
        filename: null,
        contentType: null,
      });
    } else {
      fields.set(name, {
        text: null,
        content: Buffer.from(await value.arrayBuffer()),
        filename: value.name,
        contentType: value.type,
      });
    }
  }
  return { ok: true, fields };
}
