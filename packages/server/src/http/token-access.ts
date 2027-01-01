import type { TokenScope } from "../tokens.js";
import { skillMethods } from "./skills.js";
import { workflowMethods } from "./workflows.js";
import { gateMethods } from "./gates.js";
import { dossierMethods } from "./dossier.js";
import { planMethods } from "./plans.js";
import { publicationMethods } from "./publications.js";
import { trialMethods } from "./trials.js";
import { runMethods } from "./runs.js";
import { evaluationMethods } from "./evaluations.js";
import { packageMethods } from "./packages.js";
import { proposalMethods } from "./proposals.js";
import { inboxMethods } from "./inbox.js";
import { sourceStudyMethods } from "./source-study.js";
import { scriptEffectMethods } from "./script-effects.js";
import { skillEffectSessionMethods } from "./skill-effect-sessions.js";
import { questionnaireMethods } from "./questionnaire.js";
import { draftingJobMethods } from "./drafting-jobs.js";
import { taskPromptMethods } from "./task-prompts.js";
import { workingDossierMethods } from "./working-dossier.js";

export function tokenRequestAllowed(
  scopes: readonly TokenScope[],
  path: string,
  method: string,
): boolean {
  const reads = method === "GET" || method === "HEAD";
  const effectSession = skillEffectSessionMethods(path);
  if (effectSession !== null)
    return (
      path.startsWith("/api/v1/workflows/") &&
      scopes.includes("engineer") &&
      effectSession.split(", ").includes(method)
    );
  if (workingDossierMethods(path) !== null) return scopes.includes("engineer");
  if (taskPromptMethods(path) !== null)
    return (
      reads &&
      /\/questions\/[^/]+\/prompt$/u.test(path) &&
      (scopes.includes("expert") || scopes.includes("engineer"))
    );
  if (scriptEffectMethods(path) !== null) return reads;
  if (/^\/api\/v1\/runs\/[^/]+\/gates(?:\/|$)/u.test(path))
    return (
      reads && (scopes.includes("operator") || scopes.includes("engineer"))
    );
  if (runMethods(path) !== null)
    return scopes.includes("operator") || scopes.includes("engineer");
  if (draftingJobMethods(path) !== null)
    return (
      ((scopes.includes("engineer") || scopes.includes("expert")) && reads) ||
      (scopes.includes("engineer") &&
        /\/(claim|submit|finish|renew|release|respond)$/u.test(path))
    );
  if (
    reads &&
    [
      "/api/v1/me",
      "/api/v1/me/mcp",
      "/api/v1/me/questions",
      "/api/v1/groups",
    ].includes(path)
  )
    return true;
  if (gateMethods(path) !== null)
    return reads && gateMethods(path) === "GET, HEAD";
  if (dossierMethods(path) !== null) return reads;
  if (planMethods(path) !== null) return reads;
  if (proposalMethods(path) !== null) return reads;
  if (trialMethods(path) !== null)
    return (
      reads ||
      (/\/trials$/u.test(path) &&
        (scopes.includes("operator") || scopes.includes("engineer")))
    );
  if (publicationMethods(path) !== null)
    return (
      reads && (scopes.includes("operator") || scopes.includes("engineer"))
    );
  if (evaluationMethods(path) !== null)
    return reads && scopes.includes("engineer");
  if (packageMethods(path) !== null) return reads;
  if (inboxMethods(path) !== null) return reads;
  if (sourceStudyMethods(path) !== null) return reads;
  const questionnaire = questionnaireMethods(path);
  if (questionnaire !== null && questionnaire.split(", ").includes(method)) {
    if (reads) return true;
    if (/\/comments(?:\/[^/]+)?$/u.test(path))
      return scopes.includes("expert") || scopes.includes("engineer");
    if (method === "POST" && /\/concerns$/u.test(path))
      return scopes.includes("expert") || scopes.includes("engineer");
    if (/\/(answer|submit)$/u.test(path))
      return scopes.includes("expert") || scopes.includes("engineer");
    if (method === "POST" && /\/questions\/[^/]+\/attachments$/u.test(path))
      return scopes.includes("expert") || scopes.includes("engineer");
    // Questions enter records only through a person's acceptance of a job.
    // Inferences and assumptions stay explicitly provisional; retiring one
    // removes a readiness blocker, so it also stays with a signed-in person.
    return (
      scopes.includes("engineer") &&
      ((method === "POST" && /\/(inferences|assumptions)$/u.test(path)) ||
        (method === "PATCH" &&
          /\/(inferences|assumptions)\/[^/]+$/u.test(path)))
    );
  }
  const skills = skillMethods(path);
  if (skills !== null && skills.split(", ").includes(method))
    return reads || scopes.includes("engineer") || scopes.includes("expert");
  const workflows = workflowMethods(path);
  if (workflows !== null && workflows.split(", ").includes(method))
    return (
      reads ||
      (method === "POST" &&
        /^\/api\/v1\/workflows\/[^/]+\/versions$/u.test(path) &&
        scopes.includes("engineer"))
    );
  return false;
}
