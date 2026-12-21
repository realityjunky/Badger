import {
  httpOperation,
  runRoutes,
  workflowRoutes,
  operationInput,
  operationPath,
  type httpOperations,
} from "@realityjunky/badger/operations";
import { apiUrl } from "../app/paths.js";
import { parseRun, type Run, type RunGate } from "./runs.js";
import type {
  WorkflowGateAnswer,
  RunDecisionPreview,
} from "@realityjunky/badger/workflow-runtime";
import type { GatePreview } from "./workflows.js";
import type { PublishedPackageRead, ReviewView } from "./publications.js";
type Route = (typeof httpOperations)[number];
type Finding = { message: string; code?: string; severity?: string };
export class ContractError extends Error {
  constructor(
    public readonly status: number,
    message: string,
    public readonly findings: Finding[] = [],
    public readonly currentRevision?: number,
    public readonly requestId?: string,
  ) {
    super(message);
  }
}
function findings(value: unknown): Finding[] {
  if (!Array.isArray(value)) return [];
  return value.slice(0, 128).flatMap((item): Finding[] => {
    if (typeof item === "string") return [{ message: item }];
    if (item && typeof item.message === "string")
      return [
        {
          message: item.message,
          code: typeof item.code === "string" ? item.code : undefined,
          severity:
            typeof item.severity === "string" ? item.severity : undefined,
        },
      ];
    return [];
  });
}
function invalid(): never {
  throw new ContractError(502, "Incompatible service response");
}
export function validateRecord(route: Route, value: unknown, path: string) {
  const schema = route.output;
  if (!schema.safeParse(value).success) invalid();
  try {
    if (route.path === "/runs/:runId" && route.method === "GET") {
      const run = (value as { run: Run }).run;
      if (run.id !== decodeURIComponent(path.split("?")[0].split("/").pop()!))
        invalid();
      parseRun(
        run,
        Number(
          new URLSearchParams(path.split("?")[1]).get("afterSequence") ?? 0,
        ),
      );
    }
    if (route.path.endsWith("/runs"))
      for (const run of (value as { runs: Run[] }).runs) parseRun(run);
  } catch {
    invalid();
  }
}
export async function request<T>(
  basePath: string,
  path: string,
  method = "GET",
  body?: unknown,
  signal?: AbortSignal,
): Promise<T> {
  const clean = path.split("?")[0];
  if (
    !clean.startsWith("/") ||
    clean.includes("#") ||
    clean.includes("\\") ||
    clean
      .split("/")
      .some((part) => [".", ".."].includes(decodeURIComponent(part)))
  )
    throw new ContractError(400, "Invalid operation path");
  const route = httpOperation(method, "/api/v1" + clean);
  if (!route) throw new ContractError(400, "Unknown operation");
  try {
    operationInput(route, body ?? {});
  } catch {
    throw new ContractError(400, "Invalid operation input");
  }
  const options: RequestInit = {
    method,
    credentials: "same-origin",
    signal,
    headers: body === undefined ? {} : { "content-type": "application/json" },
    body: body === undefined ? undefined : JSON.stringify(body),
  };
  const url = apiUrl(basePath, path);
  const retry =
    method === "GET" &&
    route.replay === "read" &&
    route.confirmation !== "deliver-only";
  let response: Response;
  try {
    response = await fetch(url, options);
  } catch (error) {
    if (!retry || signal?.aborted) throw error;
    return decode(await fetch(url, options), route, path);
  }
  if (
    retry &&
    [502, 503, 504].includes(response.status) &&
    !signal?.aborted &&
    !response.headers?.get("retry-after")
  ) {
    await response.body?.cancel().catch(() => undefined);
    response = await fetch(url, options);
  }
  return decode(response, route, path);
}
async function decode<T>(
  response: Response,
  route: Route,
  path: string,
): Promise<T> {
  const requestId = response.headers?.get("x-request-id") ?? undefined;
  if (Number(response.headers?.get("content-length")) > route.outputBytes)
    invalid();
  const value = await response.json().catch(() => undefined);
  if (!response.ok) {
    const revision =
      value?.label?.labelRevision ??
      value?.workflow?.revision ??
      value?.binding?.revision ??
      value?.record?.revision;
    throw new ContractError(
      response.status,
      typeof value?.error?.message === "string"
        ? value.error.message
        : "The request failed",
      findings(value?.findings),
      Number.isSafeInteger(revision) ? revision : undefined,
      requestId,
    );
  }
  if (
    value === undefined ||
    new TextEncoder().encode(JSON.stringify(value)).length > route.outputBytes
  )
    invalid();
  validateRecord(route, value, path);
  return value as T;
}
type Gate = { runId: string; gateId: string };
type Confirmation = {
  confirmed: true;
  requestId: string;
  confirmationHash: string;
};
type Version = { workflowId: string; versionId: string };
type Release = "approve" | "publish";
export const runClient = {
  records(
    basePath: string,
    runId: string | undefined,
    workflow: string | null,
    afterSequence: string | null,
    signal: AbortSignal,
  ) {
    const path = runId
      ? operationPath(runRoutes.detail, { runId }) +
        (afterSequence === null
          ? ""
          : "?afterSequence=" + encodeURIComponent(afterSequence))
      : workflow
        ? operationPath(runRoutes.workflow, { workflowId: workflow })
        : runRoutes.mine.path;
    return request<{ run?: Run; runs?: Run[] }>(
      basePath,
      path,
      "GET",
      undefined,
      signal,
    );
  },
  gates: (basePath: string, runId: string, signal: AbortSignal) =>
    call<{ gates: RunGate[] }>(
      basePath,
      runRoutes.gates,
      { runId },
      undefined,
      signal,
    ),
  preview: (basePath: string, gate: Gate, answer: WorkflowGateAnswer) =>
    call<{ preview: RunDecisionPreview }>(
      basePath,
      runRoutes.preview,
      gate,
      answer,
    ),
  answer: (
    basePath: string,
    gate: Gate,
    body: WorkflowGateAnswer & Confirmation,
  ) =>
    call<{ answer: NonNullable<RunGate["answer"]> }>(
      basePath,
      runRoutes.answer,
      gate,
      body,
    ),
};
export function releaseClient(basePath: string, version: Version) {
  const path = operationPath(workflowRoutes.review, version);
  return {
    path,
    read: (signal: AbortSignal) =>
      call<ReviewView>(
        basePath,
        workflowRoutes.review,
        version,
        undefined,
        signal,
      ),
    preview: (action: Release) =>
      request<{ preview: GatePreview }>(
        basePath,
        path + "/" + action + "-preview",
        "POST",
        {},
      ),
    confirm: (action: Release, confirmation: Confirmation) =>
      request(basePath, path + "/" + action, "POST", confirmation),
    inspect: (publicationId: string, packageHash: string) =>
      request<PublishedPackageRead>(
        basePath,
        operationPath(workflowRoutes.published, { ...version, publicationId }) +
          "?packageHash=" +
          encodeURIComponent(packageHash),
      ),
    evaluate: (body: {
      packageHash: string;
      requestId: string;
      confirmed: true;
    }) => call(basePath, workflowRoutes.evaluate, version, body),
  };
}
function call<T>(
  basePath: string,
  route: Route,
  params: Record<string, string>,
  body?: unknown,
  signal?: AbortSignal,
) {
  return request<T>(
    basePath,
    operationPath(route, params),
    route.method,
    body,
    signal,
  );
}
