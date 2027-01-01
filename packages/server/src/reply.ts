/**
 * #24's five error cases, plus `unauthenticated` for a request nobody is
 * signed in to. A failure the service cannot attribute to the request is
 * reported as `unavailable`, so the caller may retry.
 */
export type ErrorCode =
  | "invalid"
  | "denied"
  | "rejected"
  | "conflict"
  | "unavailable"
  | "unauthenticated";

export interface ResponseBody {
  status: number;
  contentType: string;
  body: string | Uint8Array;
  headers?: Record<string, string | string[]>;
}

/** One request's way to answer, carrying its request ID on every response. */
export interface Reply {
  readonly requestId: string;
  send(body: ResponseBody): void;
  json(
    status: number,
    payload: unknown,
    headers?: Record<string, string>,
  ): void;
  html(status: number, body: string): void;
  eventStream(): {
    signal: AbortSignal;
    send(event: string, data: unknown): void;
    close(): void;
  };
  error(
    status: number,
    code: ErrorCode,
    message: string,
    headers?: Record<string, string>,
  ): void;
}
