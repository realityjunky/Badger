import {
  canonicalHash,
  scriptEffectContract,
  scriptEffectReviewFindings,
  validateScriptEffectSuggestions,
  type ScriptEffectReviewRow,
} from "@realityjunky/badger";
import type { Queryable } from "../database/database.js";
import { readPersonById } from "../people.js";
import {
  appendEffectRevision,
  checkEffectEvidence,
  confirmEffectRevision,
  effectConfirmationPreview,
  effectCorrection,
  effectHead,
} from "../script-effects.js";
import { skillGroupPermissions } from "../skills/access.js";
import {
  readSkill,
  readVersion,
  type SkillVersion,
} from "../skills/library.js";
import { listWorkflowPins, type WorkflowSkillPin } from "../workflow-source.js";
import { workflowCapabilities } from "../workflow-access.js";
import { readWorkflow } from "../workflows.js";
import type { AuthorizedRequest } from "./authorized-request.js";
import { readJsonBody } from "./body.js";
import { objectInput, RequestError } from "./errors.js";

const workflowPath =
  /^\/api\/v1\/workflows\/([^/]+)\/versions\/([^/]+)\/skill-effect-reviews(?:\/(preview|save|handoff))?$/u;
const handoffPath =
  /^\/api\/v1\/skill-effect-handoffs\/([a-f0-9]{64})(?:\/(confirm|refresh))?$/u;

export function skillEffectSessionMethods(path: string) {
  const workflow = workflowPath.exec(path);
  if (workflow) return workflow[3] ? "POST" : "GET, HEAD";
  const personal = handoffPath.exec(path);
  return personal ? (personal[2] ? "POST" : "GET, HEAD") : null;
}

interface Selection {
  skillId: string;
  hash: string;
  revision: number;
  correctionId?: string;
}
interface HandoffItem extends Selection {
  confirmationHash: string;
}

function selection(input: unknown): Selection {
  const { skillId, hash, revision, correctionId } = objectInput(input);
  if (
    typeof skillId !== "string" ||
    !skillId ||
    typeof hash !== "string" ||
    !/^[a-f0-9]{64}$/u.test(hash) ||
    typeof revision !== "number" ||
    !Number.isSafeInteger(revision) ||
    revision < 0
  )
    throw new RequestError(
      400,
      "Identify the exact Skill, source hash and review revision",
    );
  if (
    correctionId !== undefined &&
    (typeof correctionId !== "string" || !/^[a-f0-9]{64}$/u.test(correctionId))
  )
    throw new RequestError(400, "Invalid correction identifier");
  return {
    skillId,
    hash,
    revision,
    ...(typeof correctionId === "string" && { correctionId }),
  };
}

function checkPin(
  pins: WorkflowSkillPin[],
  item: Pick<Selection, "skillId" | "hash">,
) {
  if (
    !pins.some((pin) => pin.skillId === item.skillId && pin.hash === item.hash)
  )
    throw new RequestError(
      409,
      "The workflow pin changed. Read the Skill reviews again.",
    );
}

async function lockVersion(
  tx: Queryable,
  item: Pick<Selection, "skillId" | "hash">,
) {
  await tx.query(
    "select skill_id from skill_versions where skill_id=$1 and hash=$2 for no key update",
    [item.skillId, item.hash],
  );
}

function pendingScripts(
  version: SkillVersion,
  scripts: ScriptEffectReviewRow[],
) {
  const byPath = new Map(scripts.map((row) => [row.path, row]));
  return version.scripts.flatMap(({ path }) => {
    const row = byPath.get(path);
    return scriptEffectReviewFindings(
      { scripts: [{ path }] },
      row ? [{ ...row, reviewed: true }] : [],
      true,
    ).length
      ? [
          {
            path,
            question:
              row?.uncertainty && !row.uncertaintyAnswer
                ? row.uncertainty
                : null,
          },
        ]
      : [];
  });
}

async function describePin(
  tx: Queryable,
  pin: WorkflowSkillPin,
  personId: string,
  detail: boolean,
) {
  const version = await readVersion(tx, pin.skillId, pin.hash);
  const active = await effectHead(tx, pin.skillId, pin.hash);
  const correction = await effectCorrection(tx, pin.workflowVersionId, active);
  const review = correction ?? active;
  const rows = review?.content.scripts ?? [];
  const pending = pendingScripts(version, rows);
  const status = !version.scripts.length
    ? "no-scripts"
    : review?.kind === "confirmation"
      ? "confirmed"
      : review?.kind === "clarification"
        ? "clarification"
        : !review || review.kind === "legacy"
          ? "not-reviewed"
          : pending.length
            ? "needs-review"
            : "ready";
  return {
    skillId: pin.skillId,
    hash: pin.hash,
    name: pin.skillName,
    status,
    revision: review?.revision ?? 0,
    scriptCount: version.scripts.length,
    pendingCount: pending.length,
    ...(correction && {
      correctionId: correction.hash,
      confirmedRevision: active!.revision,
    }),
    uploader: (await readPersonById(tx, version.uploadedBy))?.displayName,
    ownUpload: version.uploadedBy === personId,
    ...(detail && {
      scripts: version.scripts,
      inventory: version.inventory,
      current: rows,
      note: review?.content.note ?? "",
      pending,
      contract: scriptEffectContract(),
    }),
  };
}

async function propose(
  input: AuthorizedRequest,
  tx: Queryable,
  versionId: string,
  pins: WorkflowSkillPin[],
  body: Record<string, unknown>,
  save: boolean,
) {
  const item = selection(body);
  checkPin(pins, item);
  await lockVersion(tx, item);
  const version = await readVersion(tx, item.skillId, item.hash);
  if (!version.scripts.length)
    throw new RequestError(400, "This pin contains no scripts");
  const previous = await effectHead(tx, item.skillId, item.hash);
  const correction = await effectCorrection(tx, versionId, previous);
  const current = correction ?? previous;
  const { note, changes } = body;
  if (
    typeof note !== "string" ||
    note.length > 8000 ||
    !Array.isArray(changes) ||
    !changes.length
  )
    throw new RequestError(
      400,
      "Supply the recommended script changes and their review note",
    );
  let updates: ScriptEffectReviewRow[];
  try {
    updates = validateScriptEffectSuggestions(version, changes, true).map(
      (row) => ({ ...row, reviewed: false }),
    );
  } catch (error) {
    throw new RequestError(400, String(error));
  }
  const draftHash = canonicalHash({
    versionId,
    ...item,
    actorId: input.person.id,
    note,
    updates,
  });
  if (save && body.previewHash !== draftHash)
    throw new RequestError(409, "Preview the exact changes before saving them");
  const instruction = body.instruction;
  if (
    save &&
    (typeof instruction !== "string" ||
      !instruction.trim() ||
      instruction.length > 8000)
  )
    throw new RequestError(
      400,
      "Provide the person's instruction to save these changes",
    );
  if (
    save &&
    correction?.hash === draftHash &&
    correction.content.instruction === instruction
  )
    return { ...item, correctionId: draftHash, saved: true };
  if (
    save &&
    previous?.kind === "proposal" &&
    previous.content.sessionDraftHash === draftHash &&
    previous.revision === item.revision + 1 &&
    previous.content.instruction === body.instruction
  )
    return {
      skillId: item.skillId,
      hash: item.hash,
      revision: previous.revision,
      saved: true,
    };
  if (
    (previous?.revision ?? 0) !== item.revision ||
    correction?.hash !== item.correctionId
  )
    throw new RequestError(
      409,
      "The declaration review changed. Read it again.",
    );
  if (previous?.kind === "confirmation" && !note.trim())
    throw new RequestError(400, "Explain the correction to the confirmed set");
  await checkEffectEvidence(tx, input.blobs, updates);
  const oldRows = new Map(
    current?.content.scripts.map((row) => [row.path, row]),
  );
  const merged = new Map(oldRows);
  for (const row of updates) merged.set(row.path, row);
  const scripts = version.scripts.flatMap(({ path }) => merged.get(path) ?? []);
  const changed = updates.filter((row) => {
    const prior = oldRows.get(row.path);
    return (
      !prior ||
      canonicalHash({ ...prior, reviewed: false }) !== canonicalHash(row)
    );
  });
  const summary = {
    ...item,
    previewHash: draftHash,
    changes: changed.map((row) => ({
      before: oldRows.get(row.path) ?? null,
      after: row,
    })),
    pending: pendingScripts(version, scripts),
    note,
  };
  if (!save) return summary;
  if (
    !changed.length &&
    current &&
    (note === current.content.note || previous?.kind === "confirmation")
  )
    return { ...item, saved: true, unchanged: true };
  const content = {
    scripts,
    sourceJobId: null,
    workflowVersionId: versionId,
    proposalRevision:
      previous?.kind === "confirmation" ? null : item.revision + 1,
    note,
    sessionDraftHash: draftHash,
    instruction: instruction as string,
  };
  if (previous?.kind === "confirmation") {
    await tx.query(
      "insert into skill_effect_review_corrections(id,workflow_version_id,skill_id,source_hash,base_revision,actor_id,recorded_at,content) values($1,$2,$3,$4,$5,$6,$7,$8::jsonb)",
      [
        draftHash,
        versionId,
        item.skillId,
        item.hash,
        item.revision,
        input.person.id,
        input.dependencies.clock.now(),
        JSON.stringify(content),
      ],
    );
    return {
      ...item,
      correctionId: draftHash,
      saved: true,
      pending: summary.pending,
    };
  }
  const saved = await appendEffectRevision(
    tx,
    input.dependencies,
    input.context,
    version,
    previous,
    "proposal",
    content,
  );
  return {
    skillId: item.skillId,
    hash: item.hash,
    revision: saved.revision,
    saved: true,
    pending: summary.pending,
  };
}

async function handoff(
  input: AuthorizedRequest,
  tx: Queryable,
  versionId: string,
  pins: WorkflowSkillPin[],
  value: unknown,
) {
  if (!Array.isArray(value) || !value.length || value.length > 100)
    throw new RequestError(400, "Select 1–100 saved declaration sets");
  const items = value
    .map(selection)
    .sort((left, right) => left.skillId.localeCompare(right.skillId));
  if (new Set(items.map((item) => item.skillId)).size !== items.length)
    throw new RequestError(400, "Select each Skill once");
  const groups = new Map<string, HandoffItem[]>();
  for (const item of items) {
    checkPin(pins, item);
    await lockVersion(tx, item);
    const version = await readVersion(tx, item.skillId, item.hash);
    const review = await effectHead(tx, item.skillId, item.hash);
    const correction = await effectCorrection(tx, versionId, review);
    const proposed = correction ?? review;
    if (
      !proposed ||
      proposed.revision !== item.revision ||
      correction?.hash !== item.correctionId ||
      !["review", "proposal"].includes(proposed.kind)
    )
      throw new RequestError(
        409,
        "Review the current saved draft before handoff",
      );
    const { confirmationHash } = effectConfirmationPreview(
      version,
      proposed,
      version.uploadedBy,
      true,
    );
    const group = groups.get(version.uploadedBy) ?? [];
    group.push({ ...item, confirmationHash });
    groups.set(version.uploadedBy, group);
  }
  const handoffs = [];
  for (const [uploaderId, entries] of groups) {
    const id = await storeHandoff(input, tx, versionId, uploaderId, entries);
    handoffs.push({
      id,
      path: "/skill-effect-reviews/" + id,
      uploader: (await readPersonById(tx, uploaderId))?.displayName,
      ownUpload: uploaderId === input.person.id,
      count: entries.length,
    });
  }
  return { handoffs };
}

async function storeHandoff(
  input: AuthorizedRequest,
  tx: Queryable,
  versionId: string,
  uploaderId: string,
  entries: HandoffItem[],
) {
  const id = canonicalHash({ versionId, uploaderId, entries });
  await tx.query(
    `insert into skill_effect_review_handoffs(id,workflow_version_id,uploader_id,selection,created_by,created_at)
      values($1,$2,$3,$4,$5,$6) on conflict(id) do nothing`,
    [
      id,
      versionId,
      uploaderId,
      JSON.stringify(entries),
      input.person.id,
      input.dependencies.clock.now(),
    ],
  );
  return id;
}

async function reviewHandoff(
  input: AuthorizedRequest,
  tx: Queryable,
  id: string,
  action: string | undefined,
  body: Record<string, unknown>,
) {
  if (input.context.credential.kind === "token")
    throw new RequestError(403, "Sign in to review this handoff");
  const confirm = action === "confirm";
  const refresh = action === "refresh";
  const record = (
    await tx.query<{
      workflow_version_id: string;
      selection: HandoffItem[];
      confirmed_at: Date | null;
    }>(
      "select workflow_version_id,selection,confirmed_at from skill_effect_review_handoffs where id=$1 and uploader_id=$2" +
        (action ? " for update" : ""),
      [id, input.person.id],
    )
  ).rows[0];
  if (!record)
    throw new RequestError(404, "No declaration handoff for this uploader");
  const permissions = await skillGroupPermissions(
    tx,
    input.access,
    input.person,
  );
  if (confirm && (body.confirmed !== true || body.confirmationHash !== id))
    throw new RequestError(400, "Confirm the selected handoff");
  if (action)
    await tx.query(
      "select id from workflow_versions where id=$1 for no key update",
      [record.workflow_version_id],
    );
  const pins = await listWorkflowPins(tx, record.workflow_version_id);
  const sets = [];
  const updated: HandoffItem[] = [];
  let requiresConfirmation = false;
  let stale = false;
  for (const item of record.selection) {
    const skill = await readSkill(tx, item.skillId);
    if (!skill || !permissions.some((group) => group.id === skill.groupId))
      throw new RequestError(403, "Current Skill library access is required");
    if (action) await lockVersion(tx, item);
    const version = await readVersion(tx, item.skillId, item.hash);
    if (version.uploadedBy !== input.person.id)
      throw new RequestError(403, "Only the responsible uploader can confirm");
    if (record.confirmed_at) continue;
    const head = await effectHead(tx, item.skillId, item.hash);
    const already =
      head?.kind === "confirmation" &&
      head.content.confirmationHash === item.confirmationHash;
    const correction = await effectCorrection(
      tx,
      record.workflow_version_id,
      head,
    );
    const proposed = already ? head : (correction ?? head);
    const currentPin = pins.find((pin) => pin.skillId === item.skillId);
    const samePin = currentPin?.hash === item.hash;
    requiresConfirmation ||=
      !samePin || head?.kind !== "confirmation" || !!correction;
    const current =
      samePin &&
      (already ||
        (head?.revision === item.revision &&
          correction?.hash === item.correctionId));
    if (refresh) {
      if (!samePin)
        throw new RequestError(
          409,
          `The pinned version of ${skill.name} changed. Review the current version in Skills.`,
        );
      if (!proposed)
        throw new RequestError(
          409,
          `Prepare declarations for ${skill.name} before refreshing this handoff.`,
        );
      if (head?.kind === "confirmation" && !correction) {
        const confirmationHash = head.content.confirmationHash;
        if (!confirmationHash)
          throw new RequestError(
            409,
            `Reload the confirmation for ${skill.name}.`,
          );
        updated.push({
          skillId: item.skillId,
          hash: item.hash,
          revision: head.revision,
          confirmationHash,
        });
        continue;
      }
      if (current && !already) {
        updated.push(item);
      } else {
        const candidate = correction ?? proposed;
        if (!["review", "proposal"].includes(candidate.kind))
          throw new RequestError(
            409,
            `Finish the declarations for ${skill.name} before refreshing this handoff.`,
          );
        const { confirmationHash } = effectConfirmationPreview(
          version,
          candidate,
          input.person.id,
          true,
        );
        updated.push({
          skillId: item.skillId,
          hash: item.hash,
          revision: candidate.revision,
          ...(correction && { correctionId: correction.hash }),
          confirmationHash,
        });
      }
      continue;
    }
    if (!current) {
      stale = true;
      if (confirm)
        throw new RequestError(
          409,
          "A pin or declaration changed. Reload the review to see the current versions.",
        );
    }
    if (confirm && head && proposed && !already)
      await confirmEffectRevision(
        tx,
        input.dependencies,
        input.context,
        input.blobs,
        version,
        head,
        item.confirmationHash,
        canonicalHash([id, item.skillId]),
        true,
        proposed,
      );
    sets.push({
      name: skill.name,
      skillId: item.skillId,
      hash: item.hash,
      revision: item.revision,
      current,
      samePin,
      currentHash: currentPin?.hash ?? null,
      currentRevision: head?.revision ?? 0,
      note: current ? proposed?.content.note : "",
      scripts: current ? proposed?.content.scripts : [],
    });
  }
  if (refresh) {
    if (!requiresConfirmation) return { id, nothingPending: true };
    const updatedId = await storeHandoff(
      input,
      tx,
      record.workflow_version_id,
      input.person.id,
      updated,
    );
    return { id: updatedId, nothingPending: false };
  }
  if (confirm && !record.confirmed_at)
    await tx.query(
      "update skill_effect_review_handoffs set confirmed_at=$2 where id=$1",
      [id, input.dependencies.clock.now()],
    );
  return {
    confirmationHash: id,
    confirmed: !!record.confirmed_at || confirm,
    nothingPending: !record.confirmed_at && !requiresConfirmation,
    count: record.selection.length,
    stale,
    sets,
  };
}

export async function handleSkillEffectSession(input: AuthorizedRequest) {
  let body: Record<string, unknown> = {};
  if (input.method === "POST") {
    const parsed = await readJsonBody(input.request, 1024 * 1024);
    if (!parsed.ok)
      throw new RequestError(parsed.status ?? 400, parsed.message);
    body = objectInput(parsed.value);
  }
  const result = await input.database.transaction(async (tx) => {
    const personal = handoffPath.exec(input.path);
    if (personal) {
      if (personal[2])
        await tx.query("select id from people where id=$1 for no key update", [
          input.person.id,
        ]);
      return reviewHandoff(input, tx, personal[1]!, personal[2], body);
    }
    const match = workflowPath.exec(input.path)!;
    const workflowId = decodeURIComponent(match[1]!),
      versionId = decodeURIComponent(match[2]!);
    const workflow = await readWorkflow(tx, workflowId);
    if (!workflow) throw new RequestError(404, "No such workflow");
    const caps = await workflowCapabilities(
      tx,
      input.access,
      input.person,
      workflow,
    );
    if (
      !caps.read ||
      ((input.context.credential.kind === "token" || match[3]) &&
        !caps.editWorkingDossier)
    )
      throw new RequestError(
        403,
        "Only this workflow's Engineer can prepare Skill effect reviews",
      );
    const locked = await tx.query(
      "select id from workflow_versions where id=$1 and workflow_id=$2" +
        (match[3] ? " for no key update" : ""),
      [versionId, workflowId],
    );
    if (!locked.rows.length)
      throw new RequestError(404, "No such workflow version");
    const pins = await listWorkflowPins(tx, versionId);
    if (match[3] === "handoff")
      return handoff(input, tx, versionId, pins, body.selection);
    if (match[3])
      return propose(input, tx, versionId, pins, body, match[3] === "save");
    const skillId = input.url.searchParams.get("skillId");
    if (skillId)
      checkPin(pins, {
        skillId,
        hash: input.url.searchParams.get("hash") ?? "",
      });
    const skills = [];
    for (const pin of pins)
      if (!skillId || pin.skillId === skillId)
        skills.push(await describePin(tx, pin, input.person.id, !!skillId));
    return { skills };
  });
  input.reply.json(200, result);
}
