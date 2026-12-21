import { operationPath, workflowRoutes } from "@realityjunky/badger/operations";
import type { AuthoringCommandTarget } from "@realityjunky/badger";
import { createHash } from "node:crypto";
import { constants, promises as fs } from "node:fs";
import os from "node:os";
import path from "node:path";
import { Ajv } from "ajv";
import {
  canonicalHash,
  verifyPackageSnapshot,
  type AuthoringHandoff,
  type PackageSnapshot,
} from "@realityjunky/badger";
import type { BadgerApi } from "./api.js";
import { gitMetadata } from "./upload.js";
import type { LocalDraftingSessions } from "./drafting-sessions.js";

interface JobInput {
  workflowId: string;
  versionId: string;
  jobId: string;
}
interface ClaimedJob {
  authoringTarget?: AuthoringCommandTarget;
  id: string;
  kind:
    | "authoring-lane"
    | "implement-finding"
    | "verify-finding"
    | "draft-dispositions"
    | "review-vote"
    | "draft-questions"
    | "draft-follow-ups"
    | "draft-plan"
    | "source-study"
    | "restate-answer"
    | "translate-question"
    | "import-open-questions";
  roundId: string | null;
  skillId: string | null;
  questionId: string | null;
  locale: string | null;
  parentQuestionId: string | null;
  revision: number;
  status: string;
  contextHash: string;
  outputSchema: object;
  lease: { id: string; until: string; claimHash?: string };
  result: unknown;
  resultHash: string | null;
  currentResultHash?: string | null;
  currentResultPath?: string | null;
  review: { result: unknown; resultHash: string } | null;
}
interface LocalClaim extends JobInput {
  authoringTarget?: AuthoringCommandTarget;
  url: string;
  leaseId: string;
  contextHash: string;
}

interface AuthoringContext {
  priorGuidance?: {
    lane: string;
    artifacts: { path: string; content: string }[];
  }[];
  files: { path: string; text: string; hash: string }[];
  mapped?: boolean;
  handoff?: Pick<AuthoringHandoff, "hashes" | "lane">;
  companion?: { handoff: Pick<AuthoringHandoff, "hashes" | "nodeContext"> };
}

function writerTemplate(authoring?: AuthoringContext) {
  const entry = authoring?.handoff;
  const nodes = authoring?.companion?.handoff;
  if (
    !authoring?.mapped ||
    entry?.lane !== "workflow-entry" ||
    !nodes?.nodeContext
  )
    return undefined;
  const prior = new Map(
    authoring.priorGuidance?.flatMap((record) =>
      record.artifacts.map(
        (artifact) => [artifact.path, artifact.content] as const,
      ),
    ),
  );
  const artifacts = [];
  for (const node of nodes.nodeContext) {
    if (!node.artifactPath || node.contractMarkdown === undefined)
      return undefined;
    const previous = prior.get(node.artifactPath);
    artifacts.push({
      path: node.artifactPath,
      content: previous?.includes(node.contractMarkdown)
        ? previous
        : node.contractMarkdown,
    });
  }
  return {
    laneOutput: {
      schemaVersion: 2,
      lane: "workflow-entry",
      ...entry.hashes,
      artifacts: [{ path: "SKILL.md", content: prior.get("SKILL.md") ?? "" }],
      claims: [],
    },
    nodeGuidance: {
      schemaVersion: 2,
      lane: "skill-core",
      ...nodes.hashes,
      artifacts,
      claims: [],
    },
  };
}

export function jobsPath(input: { workflowId: string; versionId: string }) {
  return operationPath(workflowRoutes.jobs, input);
}

export function safePath(value: string) {
  if (
    !value ||
    value.includes("\\") ||
    /[\u0000-\u001f:]/u.test(value) ||
    value.split("/").some((p) => !p || p === "." || p === "..")
  )
    throw new Error("The job bundle contains an unsafe file path");
  if (value.split("/").some(gitMetadata))
    throw new Error(
      "A pinned Skill contains a .git path; the MCP refuses to write Git metadata into a job folder",
    );
  return value;
}

export async function writePrivateSourceFile(target: string, bytes: Buffer) {
  await fs.mkdir(path.dirname(target), { recursive: true, mode: 0o700 });
  await fs.writeFile(target, bytes, { mode: 0o600, flag: "wx" });
}

/** A bounded descriptor read refuses links, special files, and replacements. */
async function readJson(
  folder: string,
  name: string,
  limit: number,
): Promise<unknown> {
  const directory = await fs.lstat(folder);
  if (!directory.isDirectory() || directory.isSymbolicLink())
    throw new Error("Select the regular job folder returned by claim_job");
  const root = await fs.realpath(folder);
  const target = path.join(root, name);
  const handle = await fs.open(
    target,
    constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK,
  );
  try {
    const info = await handle.stat();
    const current = await fs.lstat(target);
    if (
      !info.isFile() ||
      current.isSymbolicLink() ||
      info.ino !== current.ino ||
      info.dev !== current.dev ||
      info.size > limit ||
      (await fs.realpath(target)) !== target
    )
      throw new Error(
        "Job files must be regular, contained files within the size limit",
      );
    const bytes = Buffer.alloc(limit + 1);
    let offset = 0;
    while (offset < bytes.length) {
      const { bytesRead } = await handle.read(
        bytes,
        offset,
        bytes.length - offset,
        null,
      );
      if (!bytesRead) break;
      offset += bytesRead;
    }
    const after = await fs.lstat(folder);
    if (
      offset > limit ||
      after.isSymbolicLink() ||
      after.ino !== directory.ino ||
      after.dev !== directory.dev
    )
      throw new Error("The job folder changed or exceeded the size limit");
    return JSON.parse(bytes.subarray(0, offset).toString("utf8"));
  } finally {
    await handle.close();
  }
}

export async function claimJob(
  api: BadgerApi,
  input: JobInput & { revision: number },
  sessions: LocalDraftingSessions,
) {
  const claimed = await api.request<{
    job: ClaimedJob;
    contextBundle: {
      authoring?: AuthoringContext;
      findingWork?: {
        verificationPackage?: PackageSnapshot;
        files: { path: string; text: string; hash: string }[];
        packageFiles: { path: string; content: string; hash: string }[];
      };
      pins: {
        skillId: string;
        hash: string;
        inventory: { path: string; hash: string }[];
      }[];
    };
    skills: { skillId: string; versionHash: string }[];
    files: {
      skillId: string;
      versionHash: string;
      path: string;
      hash: string;
      contentBase64: string;
    }[];
    assessment?: { assessmentHash: string };
    instructions?: string;
  }>(`${jobsPath(input)}/${input.jobId}/claim`, "POST", {
    revision: input.revision,
  });
  let folder: string | undefined;
  try {
    if (canonicalHash(claimed.contextBundle) !== claimed.job.contextHash)
      throw new Error("The job context hash does not match its bundle");
    // The kind decides which pinned Skills arrive; each arrives whole, and
    // every file is checked before anything is written.
    const expected = new Map<string, string>();
    for (const skill of claimed.skills) {
      const pin = claimed.contextBundle.pins.find(
        (p) => p.skillId === skill.skillId && p.hash === skill.versionHash,
      );
      if (!pin)
        throw new Error(
          "The job ships a Skill version its context does not pin",
        );
      for (const file of pin.inventory)
        expected.set(`${pin.skillId}/${pin.hash}/${file.path}`, file.hash);
    }
    const writes = claimed.files.map((file) => {
      const relative = safePath(
        `${file.skillId}/${file.versionHash}/${file.path}`,
      );
      const bytes = Buffer.from(file.contentBase64, "base64");
      if (
        expected.get(relative) !== file.hash ||
        createHash("sha256").update(bytes).digest("hex") !== file.hash
      )
        throw new Error("A pinned Skill file does not match its inventory");
      expected.delete(relative);
      return { relative, bytes };
    });
    if (expected.size)
      throw new Error("The job bundle is missing pinned Skill files");
    folder = await fs.mkdtemp(path.join(os.tmpdir(), "badger-drafting-"));
    await fs.chmod(folder, 0o700);
    for (const { relative, bytes } of writes) {
      await writePrivateSourceFile(
        path.join(folder, "skills", relative),
        bytes,
      );
    }
    const snapshot = claimed.contextBundle.findingWork?.verificationPackage;
    if (snapshot) {
      for (const file of verifyPackageSnapshot(snapshot).files) {
        await writePrivateSourceFile(
          path.join(folder, "package", safePath(file.path)),
          Buffer.from(file.content, "base64"),
        );
      }
    }
    for (const file of snapshot
      ? []
      : (claimed.contextBundle.findingWork?.packageFiles ?? [])) {
      const relative = safePath(file.path);
      if (
        !relative.startsWith("implementation/") ||
        createHash("sha256").update(file.content).digest("hex") !== file.hash
      )
        throw new Error(
          "The package implementation file differs from its assignment",
        );
      await writePrivateSourceFile(
        path.join(folder, "package", relative),
        Buffer.from(file.content),
      );
    }
    for (const file of claimed.contextBundle.authoring?.files ??
      claimed.contextBundle.findingWork?.files ??
      []) {
      const relative = safePath(file.path);
      if (
        !relative.startsWith("inputs/") ||
        createHash("sha256").update(file.text).digest("hex") !== file.hash
      )
        throw new Error("An Authoring input differs from its bounded context");
      const target = path.join(folder, relative);
      await fs.mkdir(path.dirname(target), { recursive: true, mode: 0o700 });
      await fs.writeFile(target, file.text, { mode: 0o600, flag: "wx" });
    }
    const claim: LocalClaim = {
      workflowId: input.workflowId,
      versionId: input.versionId,
      jobId: input.jobId,
      url: api.url,
      leaseId: claimed.job.lease.id,
      contextHash: claimed.job.contextHash,
      ...(claimed.job.authoringTarget && {
        authoringTarget: claimed.job.authoringTarget,
      }),
    };
    for (const [name, value] of [
      ["context.json", claimed.contextBundle],
      ["output-schema.json", claimed.job.outputSchema],
      ["claim.json", claim],
      ["job.json", claimed.job],
    ] as const)
      await fs.writeFile(
        path.join(folder, name),
        JSON.stringify(value, null, 2),
        { mode: 0o600, flag: "wx" },
      );
    const previous = claimed.job.review?.result ?? claimed.job.result;
    const initial = previous ?? writerTemplate(claimed.contextBundle.authoring);
    if (initial !== undefined && initial !== null)
      await fs.writeFile(
        path.join(folder, "result.json"),
        JSON.stringify(initial, null, 2),
        { mode: 0o600, flag: "wx" },
      );
    if (claimed.instructions)
      await fs.writeFile(
        path.join(folder, "instructions.md"),
        claimed.instructions,
        { mode: 0o600, flag: "wx" },
      );
    sessions.remember(claim);
    if (claimed.assessment)
      sessions.assessed(claim, claimed.assessment.assessmentHash);
    return {
      assessment: claimed.assessment,
      folder,
      jobId: input.jobId,
      kind: claimed.job.kind,
      roundId: claimed.job.roundId,
      parentQuestionId: claimed.job.parentQuestionId,
      skillId: claimed.job.skillId,
      questionId: claimed.job.questionId,
      locale: claimed.job.locale,
      skills: claimed.skills,
      revision: claimed.job.revision,
      contextHash: claimed.job.contextHash,
      leaseUntil: claimed.job.lease.until,
      resultFile: path.join(folder, "result.json"),
      hasPreviousSuggestions: previous !== null && previous !== undefined,
      currentResultHash:
        claimed.job.currentResultHash ??
        claimed.job.review?.resultHash ??
        claimed.job.resultHash,
      instructionsFile: claimed.instructions
        ? path.join(folder, "instructions.md")
        : null,
      message: claimed.instructions
        ? "This is a fresh editing session. Read the current result.json when present; it includes other people's saved changes since any previous claim. Do not replace it with an old claim folder's copy. Read instructions.md, context.json, output-schema.json and the pinned files, then submit suggestions for a person's review."
        : claimed.job.kind === "source-study"
          ? "Read context.json and its versioned scriptEffectContract, output-schema.json, and the exact target Skill files under skills/, including invoked helpers and configuration. Never execute source code. Draft facts and scriptEffects in result.json, leaving interfaces empty. Cross-Skill analysis belongs to questionnaire discovery. Preserve uncertainty and omitted coverage as pending, then submit_job. The original uploader can optionally confirm the declarations on the Skill version in the library."
          : "Read context.json, any bounded Authoring files under inputs/, and the Skill files under skills/; `skills` lists the pinned versions this kind reads. Write result.json using output-schema.json, then submit_job. Results remain suggestions until a person accepts them.",
    };
  } catch (error) {
    if (folder)
      await fs
        .rm(folder, { recursive: true, force: true })
        .catch(() => undefined);
    await api
      .request(`${jobsPath(input)}/${input.jobId}/release`, "POST", {
        leaseId: claimed.job.lease.id,
        contextHash: claimed.job.contextHash,
      })
      .catch(() => undefined);
    throw error;
  }
}

async function ownedClaim(
  api: BadgerApi,
  input: JobInput & { folder: string },
  sessions: LocalDraftingSessions,
) {
  const claim = (await readJson(
    input.folder,
    "claim.json",
    16384,
  )) as Partial<LocalClaim> | null;
  if (
    !claim ||
    claim.url !== api.url ||
    claim.workflowId !== input.workflowId ||
    claim.versionId !== input.versionId ||
    claim.jobId !== input.jobId ||
    typeof claim.leaseId !== "string" ||
    typeof claim.contextHash !== "string"
  )
    throw new Error("This folder belongs to another job or deployment");
  const session = claim as LocalClaim;
  if (!sessions.owns(session))
    throw new Error(
      "This claim belongs to another MCP session or has ended. List jobs, claim the latest revision and read its new folder before editing; an old folder may omit someone else's changes",
    );
  return session;
}

export async function respondToJob(
  api: BadgerApi,
  input: JobInput & {
    folder?: string;
    action: string;
    assessmentHash: string;
    requestId: string;
    observationId?: string;
    findingId?: string;
    text?: string;
  },
  sessions: LocalDraftingSessions,
) {
  const claim = input.folder
    ? await ownedClaim(api, { ...input, folder: input.folder }, sessions)
    : undefined;
  const { action, assessmentHash, requestId, observationId, findingId, text } =
    input;
  return api.request(
    `${jobsPath(input)}/${encodeURIComponent(input.jobId)}/respond`,
    "POST",
    {
      action,
      assessmentHash,
      requestId,
      observationId,
      findingId,
      text,
      leaseId: claim?.leaseId,
      contextHash: claim?.contextHash,
    },
  );
}
export async function readJobAssessment(
  api: BadgerApi,
  input: JobInput & { since?: string; waitSeconds?: number },
) {
  const read = () =>
    api.request<{ assessment: { assessmentHash: string; state: string } }>(
      `${jobsPath(input)}/${encodeURIComponent(input.jobId)}/assessment`,
    );
  const end = Date.now() + (input.waitSeconds ?? 0) * 1000;
  let snapshot = await read();
  while (
    input.since &&
    snapshot.assessment.assessmentHash === input.since &&
    Date.now() < end
  ) {
    await new Promise((resolve) =>
      setTimeout(resolve, Math.min(2500, Math.max(0, end - Date.now()))),
    );
    snapshot = await read();
  }
  return {
    ...snapshot,
    changed: snapshot.assessment.assessmentHash !== input.since,
  };
}

export async function finishJob(
  api: BadgerApi,
  input: JobInput & { folder: string; assessmentHash?: string },
  action: "submit" | "finish" | "release",
  sessions: LocalDraftingSessions,
) {
  const session = await ownedClaim(api, input, sessions);
  const claim = session;
  let result: unknown;
  let revision: number | undefined;
  if (action !== "release") {
    // Reload the authoritative schema; an edited local schema grants nothing.
    const { job } = await api.request<{ job: ClaimedJob }>(
      `${jobsPath(input)}/${input.jobId}`,
    );
    if (
      job.status !== "claimed" ||
      job.contextHash !== claim.contextHash ||
      (job.lease?.claimHash !== undefined &&
        job.lease.claimHash !== canonicalHash(claim.leaseId))
    ) {
      sessions.forget(session);
      throw new Error(
        "The editing session ended or its inputs changed. List jobs, claim the latest revision and read the new result.json; other people may have changed it. Never resubmit an old folder's result without reconciling it",
      );
    }
    revision = job.revision;
    if (action === "submit") {
      result = await readJson(input.folder, "result.json", 1024 * 1024);
      const ajv = new Ajv({ strict: false });
      const valid = ajv.compile(job.outputSchema);
      if (!valid(result))
        throw new Error(
          `The result does not match the job's output schema: ${ajv.errorsText(valid.errors)}`,
        );
    }
  }
  const assessmentHash =
    action === "finish"
      ? (input.assessmentHash ?? sessions.lastAssessment(session))
      : undefined;
  const response = await api.request<{
    job: ClaimedJob;
    assessment?: { assessmentHash: string; state: string };
    savedDraft?: {
      resultHash: string | null;
      resultPath: string;
      revision: number;
      claimRetained: boolean;
      legacySubmission: boolean;
    };
  }>(`${jobsPath(input)}/${input.jobId}/${action}`, "POST", {
    leaseId: claim.leaseId,
    contextHash: claim.contextHash,
    ...(claim.authoringTarget && { authoringTarget: claim.authoringTarget }),
    ...(revision === undefined ? {} : { revision }),
    ...(action === "submit" ? { result, keepClaim: true } : {}),
    ...(action === "release" ? { reason: "requested" } : {}),
    ...(assessmentHash && { assessmentHash }),
  });
  if (action !== "submit" || response.job.status !== "claimed")
    sessions.forget(session);
  if (
    action === "submit" &&
    response.assessment &&
    response.job.status === "claimed"
  )
    sessions.assessed(session, response.assessment.assessmentHash);
  const { savedDraft: serverSavedDraft, ...jobResponse } = response;
  const savedDraft =
    action === "submit"
      ? {
          ...(serverSavedDraft ?? {
            resultHash:
              response.job.currentResultHash ??
              response.job.review?.resultHash ??
              response.job.resultHash,
            resultPath: `job.${response.job.currentResultPath ?? (response.job.review ? "review.result" : "result")}`,
            revision: response.job.revision,
            claimRetained: response.job.status === "claimed",
            legacySubmission: false,
          }),
          submittedResultHash: canonicalHash(result),
        }
      : undefined;
  return action !== "release"
    ? {
        ...(savedDraft ? { savedDraft } : {}),
        ...jobResponse,
        requiresPerson: response.assessment
          ? response.assessment.state === "awaiting-review"
          : response.job.status === "submitted",
        dashboardUrl:
          response.job.kind === "authoring-lane" ||
          response.job.kind === "review-vote" ||
          [
            "implement-finding",
            "verify-finding",
            "draft-dispositions",
          ].includes(response.job.kind)
            ? `${api.url}/workflows/${encodeURIComponent(input.workflowId)}/versions/${encodeURIComponent(input.versionId)}#package`
            : response.job.kind === "draft-plan"
              ? `${api.url}/workflows/${encodeURIComponent(input.workflowId)}/versions/${encodeURIComponent(input.versionId)}#plan`
              : `${api.url}/questionnaire?workflow=${encodeURIComponent(input.workflowId)}&version=${encodeURIComponent(input.versionId)}&panel=suggestions`,
        message:
          response.assessment?.state === "review-needed" &&
          savedDraft?.claimRetained
            ? "Review the saved guidance now in this claim. Bind the vote to assessment.reviewedDraftHash. Remove packageReview before any edits and submit_job again."
            : response.assessment?.state === "staged"
              ? "Badger staged the exact assessed outputs. Check relatedJobs and evaluation_status for the next step."
              : action === "submit"
                ? `The latest draft was saved with hash ${savedDraft!.resultHash} at ${savedDraft!.resultPath}. job.result and job.resultHash preserve the first submission; use job.currentResultHash and job.currentResultPath for the current draft. ${savedDraft!.claimRetained ? "This MCP session keeps the job claimed for follow-up changes. Edit result.json and call submit_job again as needed. Read the server assessment, present the choices in chat, and wait for the Engineer to request handoff." : "The claim was released. Update and restart the local Badger MCP before continuing an iterative drafting session."}`
                : "The drafting session is finished. A person can review and edit the suggestions in the dashboard, or claim the job again with an Agent. Only a person can accept or discard them.",
      }
    : response;
}
