import type { IncomingMessage, ServerResponse } from "node:http";
import type { ErrorCode, ResponseBody, Reply } from "../reply.js";

export type { ErrorCode, ResponseBody, Reply } from "../reply.js";

const BASE_HEADERS: Record<string, string> = {
  "x-content-type-options": "nosniff",
  "referrer-policy": "no-referrer",
  "content-security-policy":
    "default-src 'none'; base-uri 'none'; form-action 'none'; frame-ancestors 'none'",
  "cache-control": "no-store",
};

export function replyTo(
  request: IncomingMessage,
  response: ServerResponse,
  requestId: string,
): Reply {
  const send = (body: ResponseBody): void => {
    response.writeHead(body.status, {
      ...BASE_HEADERS,
      ...body.headers,
      "content-type": body.contentType,
      "x-request-id": requestId,
    });
    response.end(request.method === "HEAD" ? undefined : body.body);
  };
  const json = (
    status: number,
    payload: unknown,
    headers?: Record<string, string>,
  ): void => {
    send({
      status,
      contentType: "application/json; charset=utf-8",
      body: `${JSON.stringify(payload)}\n`,
      headers,
    });
  };
  return {
    requestId,
    send,
    json,
    eventStream: () => {
      const controller = new AbortController();
      response.on("close", () => controller.abort());
      response.writeHead(200, {
        ...BASE_HEADERS,
        "content-type": "text/event-stream; charset=utf-8",
        "x-request-id": requestId,
        "x-accel-buffering": "no",
        connection: "keep-alive",
      });
      response.flushHeaders();
      return {
        signal: controller.signal,
        send: (event, data) => {
          if (controller.signal.aborted) return;
          if (
            !response.write(
              `event: ${event}\ndata: ${JSON.stringify(data)}\n\n`,
            )
          ) {
            // A slow client reconnects and reloads a snapshot; never buffer
            // an unbounded stream of invalidations in the server.
            response.end();
            controller.abort();
          }
        },
        close: () => {
          response.end();
          controller.abort();
        },
      };
    },
    html: (status, body) => {
      send({ status, contentType: "text/html; charset=utf-8", body });
    },
    error: (status, code, message, headers) => {
      send({
        status,
        contentType: "application/json; charset=utf-8",
        body: `${JSON.stringify({ error: { code, message }, requestId })}\n`,
        headers,
      });
    },
  };
}
