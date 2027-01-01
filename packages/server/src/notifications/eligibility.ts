import { accessFor } from "../authorization.js";
import type { ServiceConfig } from "../config.js";
import type { Queryable } from "../database/database.js";
import { readPersonById } from "../people.js";
import { skillGroupPermissions } from "../skills/access.js";
import { readSkill, readVersion } from "../skills/library.js";
import { questionnaireCapabilities } from "../questionnaire/access.js";
import { readQuestions } from "../questionnaire/store.js";
import { workflowCapabilities } from "../workflow-access.js";
import { readWorkflow } from "../workflows.js";
import type { NotificationItemRow } from "./messages.js";
import {
  eligibleRunGateRecipient,
  eligibleRunGateInvitation,
} from "../run-gates.js";

/** Loads each value once per call, however many items share it. */
function loadOnce() {
  const loaded = new Map<string, Promise<unknown>>();
  return <T>(key: readonly string[], load: () => Promise<T>): Promise<T> => {
    const id = JSON.stringify(key);
    let value = loaded.get(id) as Promise<T> | undefined;
    if (value === undefined) {
      value = load();
      loaded.set(id, value);
    }
    return value;
  };
}

/** Resolve current capabilities through the same authorities as HTTP reads and writes. */
export async function eligibleNotificationItems(
  tx: Queryable,
  config: ServiceConfig,
  items: NotificationItemRow[],
) {
  // A person's access, roles, and answerable questions are resolved once,
  // not once per item: a Round gives each expert an item per question.
  const once = loadOnce();
  const eligible: NotificationItemRow[] = [];
  for (const item of items) {
    // Pending invitations still own their in-app item through a live binding.
    if (item.person_id === null) {
      if (
        item.binding_id !== null &&
        (item.run_gate_id === null ||
          (await eligibleRunGateInvitation(
            tx,
            item.run_gate_id,
            item.binding_id,
          )))
      )
        eligible.push(item);
      continue;
    }
    const personId = item.person_id;
    const person = await once(["person", personId], () =>
      readPersonById(tx, personId),
    );
    if (person === null || person.status !== "active") continue;
    const workflow = await once(["workflow", item.workflow_id], () =>
      readWorkflow(tx, item.workflow_id),
    );
    if (workflow === null) continue;
    const access = await once(["access", personId], () =>
      accessFor(tx, person, null, config),
    );
    if (item.kind === "script-effect-review") {
      if (item.effect_skill_id === null || item.effect_source_hash === null)
        continue;
      const skill = await once(["skill", item.effect_skill_id], () =>
        readSkill(tx, item.effect_skill_id!),
      );
      const version = await once(
        ["source", item.effect_skill_id, item.effect_source_hash],
        () => readVersion(tx, item.effect_skill_id!, item.effect_source_hash!),
      );
      const groups = await once(["skill-access", personId], () =>
        skillGroupPermissions(tx, access, person),
      );
      if (!groups.some((group) => group.id === skill?.groupId)) continue;
      const canReview =
        item.gate === "script-effect-clarification"
          ? (
              await once(["capabilities", personId, workflow.id], () =>
                workflowCapabilities(tx, access, person, workflow),
              )
            ).manageSourceStudy
          : version.uploadedBy === person.id;
      if (canReview) eligible.push(item);
      continue;
    }
    const capabilities = await once(
      ["capabilities", personId, workflow.id],
      () => workflowCapabilities(tx, access, person, workflow),
    );
    if (!capabilities.read) continue;
    if (item.run_gate_id !== null) {
      if (
        await once(["run-gate", item.run_gate_id, personId], () =>
          eligibleRunGateRecipient(tx, item.run_gate_id!, person),
        )
      )
        eligible.push(item);
      continue;
    }
    const questionnaire = await once(
      ["questionnaire", personId, workflow.id],
      () => questionnaireCapabilities(tx, access, person, workflow.id),
    );
    let canAct: boolean;
    switch (item.kind) {
      case "question-assigned":
        canAct =
          questionnaire.answer &&
          item.question_id !== null &&
          (
            await once(
              ["answerable", item.workflow_version_id, personId],
              async () =>
                new Set(
                  (
                    await readQuestions(
                      tx,
                      item.workflow_version_id,
                      personId,
                      false,
                    )
                  )
                    .filter((question) => question.canAnswer)
                    .map((question) => question.id),
                ),
            )
          ).has(item.question_id);
        break;
      case "evaluation-finished":
        canAct = capabilities.read;
        break;
      case "trial-submitted":
        canAct = capabilities.publish;
        break;
      case "restatement-ready":
        canAct = questionnaire.acknowledge;
        break;
      case "answer-submitted":
      case "question-reopened":
      case "concern-raised":
      case "finding-updated":
      case "package-published":
      case "job-submitted":
        canAct = questionnaire.compose;
        break;
      case "gate-ready":
        canAct =
          item.gate === "publication"
            ? capabilities.publish
            : item.gate === "dossier"
              ? capabilities.approveDossier
              : item.gate === "proposal"
                ? capabilities.approveProposal
                : item.gate === "plan"
                  ? capabilities.approvePlan
                  : capabilities.confirmSources;
        break;
      case "gate-invalidated":
        canAct =
          item.gate === "package" || item.gate === "publication"
            ? capabilities.read
            : questionnaire.compose || capabilities.approveDossier;
        break;
    }
    if (canAct) eligible.push(item);
  }
  return eligible;
}
