import {
  httpOperation,
  apiOperations,
  workflowRoutes,
  operationInput,
  operationPath,
  type httpOperations,
} from "@realityjunky/badger/operations";
import { apiUrl } from "../app/paths.js";
import { parseRun, type Run } from "./runs.js";
import { endpoints, type DashboardResponses } from "./responses.js";
import type { WorkflowGateAnswer } from "@realityjunky/badger/workflow-runtime";
import type { PublishedPackageRead } from "./publications.js";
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
    if (route === workflowRoutes.published) {
      const { publication } = value as PublishedPackageRead;
      const [pathname, query] = path.split("?");
      const expected = new URLSearchParams(query).get("packageHash");
      if (
        publication.id !== decodeURIComponent(pathname.split("/").at(-2)!) ||
        (expected !== null && publication.packageHash !== expected)
      )
        invalid();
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
const operations = new Map(
  apiOperations.map((route) => [route.method + " " + route.path, route]),
);
type ParameterNames<Path extends string> =
  Path extends `${string}:${infer Name}/${infer Rest}`
    ? Name | ParameterNames<Rest>
    : Path extends `${string}:${infer Name}`
      ? Name
      : never;
export function call<Key extends keyof DashboardResponses>(
  basePath: string,
  key: Key,
  params: Record<ParameterNames<Key>, string>,
  body?: unknown,
  signal?: AbortSignal,
  query?: Record<string, string>,
) {
  const route = operations.get(key);
  if (!route) throw new ContractError(400, "Unknown operation");
  const suffix = query ? "?" + new URLSearchParams(query).toString() : "";
  return request<DashboardResponses[Key]>(
    basePath,
    operationPath(route, params) + suffix,
    route.method,
    body,
    signal,
  );
}
const { runs, workflows, release } = endpoints;
export const runClient = {
  records(
    basePath: string,
    runId: string | undefined,
    workflow: string | null,
    afterSequence: string | null,
    signal: AbortSignal,
  ): Promise<{ run?: Run; runs?: Run[] }> {
    if (runId)
      return call(
        basePath,
        runs.detail,
        { runId },
        undefined,
        signal,
        afterSequence === null ? undefined : { afterSequence },
      );
    if (workflow)
      return call(
        basePath,
        runs.workflow,
        { workflowId: workflow },
        undefined,
        signal,
      );
    return call(basePath, runs.mine, {}, undefined, signal);
  },
  gates: (basePath: string, runId: string, signal: AbortSignal) =>
    call(basePath, runs.gates, { runId }, undefined, signal),
  preview: (basePath: string, gate: Gate, answer: WorkflowGateAnswer) =>
    call(basePath, runs.preview, gate, answer),
  answer: (
    basePath: string,
    gate: Gate,
    body: WorkflowGateAnswer & Confirmation,
  ) => call(basePath, runs.answer, gate, body),
};
export function releaseClient(basePath: string, version: Version) {
  return {
    path: operationPath(workflowRoutes.review, version),
    read: (signal: AbortSignal) =>
      call(basePath, workflows.review, version, undefined, signal),
    preview: (action: Release) =>
      call(basePath, release[`${action}-preview`], version, {}),
    confirm: (action: Release, confirmation: Confirmation) =>
      call(basePath, release[action], version, confirmation),
    inspect: (publicationId: string, packageHash: string) =>
      call(
        basePath,
        workflows.published,
        { ...version, publicationId },
        undefined,
        undefined,
        { packageHash },
      ),
    evaluate: (body: {
      packageHash: string;
      requestId: string;
      confirmed: true;
    }) => call(basePath, workflows.evaluate, version, body),
  };
}

export function trialUrls(
  basePath: string,
  target: { workflowId: string; publicationId: string },
  trialId: string,
) {
  return {
    report: apiUrl(
      basePath,
      operationPath(workflowRoutes.trialReport, { ...target, trialId }),
    ),
    transcript: apiUrl(
      basePath,
      operationPath(workflowRoutes.trialTranscript, { ...target, trialId }),
    ),
  };
}

export function trialClient(
  basePath: string,
  target: { workflowId: string; publicationId: string },
) {
  return {
    list: (signal?: AbortSignal) =>
      call(basePath, workflows.trials, target, undefined, signal),
    accept: (
      trialId: string,
      confirmation: { confirmed: true; requestId: string },
    ) =>
      call(
        basePath,
        workflows.acceptTrial,
        { ...target, trialId },
        confirmation,
      ),
    urls: (trialId: string) => trialUrls(basePath, target, trialId),
  };
}
