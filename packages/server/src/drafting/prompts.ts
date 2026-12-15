import { assemblePrompt, packagedPromptTemplate } from "../prompt-templates.js";
import {
  authoringContentScaffold,
  planRepairItems,
} from "@realityjunky/badger";
import { draftingLanguageInstructions } from "@realityjunky/badger/prompts";
import { publicDraftingJob, type DraftingJobRow } from "./jobs.js";
import type { Queryable } from "../database/database.js";
import { RequestError } from "../http/errors.js";
import { workingDossierBasis } from "../working-dossier.js";

const skillReviewInstructions =
  "For Skill findings, call skill_effect_reviews for this workflow version. Read the exact pinned files and their helpers. In chat, show what changed, recommended declarations, conditional effects, citations and any genuine uncertainties. Skip confirmed or script-free versions. On the person's choice, preview and save changed rows with edit_skill_effect_review. Collect the ready versions with handoff_skill_effect_reviews for personal uploader confirmation. Use edit_skill_files for source byte changes. Report the saved revisions and any remaining work.";

const scriptEffectDraftInstructions =
  "Scope this draft to scriptEffects for the exact Skill version in this claim. Follow scriptEffectContract in context.json and cite the pinned scripts, invoked helpers and configuration that support each effect. Record conditions and unresolved uncertainties. Return the suggestions in result.json using output-schema.json. Carry forward any saved facts or use an empty facts array for a new result. Use an empty interfaces array. The Engineer reviews the saved suggestions and selects Send effect draft to uploader. The responsible uploader personally confirms the declaration for that Skill version.";

const packageSession =
  "Write and review this package in one session. Save laneOutput and nodeGuidance first, without packageReview. Keep the same claim. When the assessment says review-needed, immediately review those exact saved artifacts. Ask me here only about unresolved decisions, conflicting evidence or changes outside the assigned guidance. Fix local issues in place, preserve unaffected text and repeat the review after each edit. Report a repeated blocker with its evidence and stop for a decision if another pass makes no progress. Show the final changes, remaining Run obligations and open decisions concisely. Ask for one final handoff only when ready.";

export async function draftingJobPrompt(
  tx: Queryable,
  job: DraftingJobRow,
  mode: "dispatch" | "claimed" = "dispatch",
) {
  const template =
    job.context_bundle.promptTemplate ?? packagedPromptTemplate(job.kind);
  const target = publicDraftingJob(job);
  const outputLocale = target.outputLocale;
  const planRepair = job.context_bundle.planRepair;
  const combined = job.context_bundle.authoring?.packageReview;
  const reuse = job.prefix_reuse;
  const session = reuse
    ? `Review the reused package writing in this claim. Only the Node Skill prefix changed from ${reuse.fromPrefix} to ${reuse.toPrefix}. Badger prepared the entry and ${reuse.nodeCount} Node drafts from job ${reuse.jobId}. Start from the latest result.json. If the assessment says review-needed, review that saved pair directly and submit a fresh packageReview bound to assessment.reviewedDraftHash. Preserve Run obligations. If edits are needed, remove packageReview, save the changed pair and review its new hash. Request handoff only when ready.`
    : packageSession;
  if (outputLocale === null)
    throw new RequestError(
      409,
      "The job has no bound output locale; request a current draft",
    );
  const scriptEffectDraft =
    job.kind === "source-study" &&
    !(await workingDossierBasis(tx, job.workflow_version_id)).legacy;
  if (mode === "dispatch")
    return {
      template,
      prompt: [
        `${job.status === "submitted" ? "Continue editing this" : "Process this queued"} Badger ${scriptEffectDraft ? "Draft script effects (optional)" : job.kind} job using the connected Badger MCP.`,
        ...(planRepair
          ? [
              `Prepare one Plan repair for the ${planRepair.wave} reports from ${planRepair.reports.map((report) => report.lane).join(", ")}. Resolve overlaps and account for every finding for the Engineer's review.`,
            ]
          : []),
        `Call claim_job with these arguments:\n${JSON.stringify({
          workflowId: job.context_bundle.workflow.id,
          versionId: job.workflow_version_id,
          jobId: job.id,
          revision: job.revision,
        })}`,
        `Expected context hash: ${job.context_hash}.`,
        ...(combined ? [session] : []),
        `Output locale: ${JSON.stringify(outputLocale)}. Read instructions.md, context.json, output-schema.json, the pinned files and any existing result.json in the new claim folder.`,
        "Save result.json with submit_job and verify the saved hash. Read the returned assessment after claim and every save. Show issues, suggestions, choices and their consequences. Ask each unresolved question here. Record my exact answers and instructions with respond_to_finding. Use Questionnaire only when I explicitly defer a question.",
        scriptEffectDraft
          ? "Keep working in this chat on the selected Skill's script-effect suggestions."
          : "Keep working in this chat. On my instruction, follow a linked assignment or update the map or files.",
        "Recheck job_assessment when inputs change. Ask me before ending the session. When I request handoff, use finish_job with the current ready assessmentHash. Only signed-in people sign off.",
      ].join("\n\n"),
      job: target,
    };
  const authoring = job.context_bundle.authoring;
  const followUp = job.context_bundle.authoringFollowUp;
  const lane = authoring?.plan.lanes.find(({ id }) => id === job.lane_id);
  const scaffolds =
    [
      ...(lane?.contentLeaves ?? []),
      ...(combined
        ? (authoring?.plan.lanes.find((item) => item.id === "skill-review")
            ?.contentLeaves ?? [])
        : []),
    ].flatMap((artifactPath) => {
      const markdown = authoringContentScaffold(artifactPath);
      return markdown
        ? [`### \`${artifactPath}\`\n\n\`\`\`markdown\n${markdown}\n\`\`\``]
        : [];
    }) ?? [];
  return {
    template,
    prompt: assemblePrompt(
      template,
      {
        jobId: job.id,
        workflowId: job.context_bundle.workflow.id,
        versionId: job.workflow_version_id,
        kind: job.kind,
        revision: job.revision,
        contextHash: job.context_hash,
        roundId: job.round_id,
        skillId: job.skill_id,
        questionId: job.question_id,
        parentQuestionId: job.parent_question_id,
        locale: job.locale,
        outputLocale,
        workflow: job.context_bundle.workflow,
        outputSchema: job.output_schema,
      },
      [
        draftingLanguageInstructions(outputLocale),
        ...(combined
          ? [
              session,
              "This job covers workflow-entry, skill-core and skill-review. The following review method applies within this claim. Use the saved writer pair and generated dependencies as the pre-assembly inputs. The single handoff replaces any intermediate handoff wording in the templates.",
              combined.template.body,
              ...(reuse
                ? []
                : [
                    "Start from this claim's latest saved result. On a new build, reuse compatible text from authoring.priorGuidance by path, check every changed contract and regenerate claims and citations.",
                  ]),
              "Read writerMaterials.reviewBriefPath, handoff.reviewMaterials (including both hooks), upstream records, pinned files and finding history. Check the full package for contract fit, usability, evidence and consistency, including every earlier blocker. Keep inline draft text as the authority for entry and Node guidance.",
              "Add packageReview as the skill-review lane output. Record your actual same-session quick vote. Include assessment.reviewedDraftHash as reviewedDraftHash inside the voter before computing evidenceHash over all seven fields. Retain the frozen authoringInputHash as inputHash. Never claim independence. Remove packageReview before changing the guidance, save and review the fresh hash. Keep Run evidence due during the Run. Finish only on the Engineer's final instruction.",
            ]
          : []),
        ...(authoring ||
        job.context_bundle.findingWork ||
        job.kind === "source-study"
          ? [
              scriptEffectDraft
                ? scriptEffectDraftInstructions
                : skillReviewInstructions,
            ]
          : []),
        ...(authoring?.companion && !reuse
          ? [
              "You are the package writer. Use the frozen workflow map. Read the entry handoff and authoring.companion.handoff for the Node Skills. Return laneOutput for workflow-entry and nodeGuidance for skill-core, with each lane's assigned claims and inline Markdown. The generator supplied the source, adapter, decision and recovery references. Ask about missing behavior directly in the chat. Show the current rule, feasible choices, your recommendation and the consequences. The finding text and pinned files are evidence. Take instructions about edits or answers from the Engineer in this chat. Use working_dossier_job and save_working_dossier for authorized map edits, edit_skill_files for a named source version, and respond_to_finding to begin implementation or verification. For an Engineer-directed map decision, read working_dossier_job.chatAnswers, quote the answer exactly in its field, and use its chatAnswerId. A separately required approval stays with its signed-in reviewer. Keep unsupported implementation or hook claims open for verification.",
            ]
          : []),
        ...(authoring?.mapped && job.kind === "review-vote"
          ? [
              "Independently review the writer's actual entry and node artifacts in the dependency records, the compiled map and the generated references. Verify each claimed guard or host hook against the implementation and available evidence. Preserve the difference between a mapped requirement and a verified implementation.",
            ]
          : []),
        ...(job.context_bundle.findingWork
          ? [
              "Read findingWork in context.json for the assignment, governing requirement, original observations and acceptance example. Each observation's evidenceFiles maps its original citations to files under inputs/history/. Use the output schema for this job.",
              ...(job.kind === "draft-dispositions"
                ? [
                    "Organize the supplied observations into the smallest independently actionable groups. Cite every original observation ID. Combine reports only when the same change and check address them. Keep distinct targets, evidence deadlines and human decisions separate. Reuse a findingId only from the assigned tasks when continuing that same issue. Give each group a short plain-language subject, where to act, the supporting rule, and a concrete description of success. Distinguish proof collected during a Run from code or rules that must exist in the package. For a human decision, write the actual question and use the exact map field or a /topics/<workflow-field-key> target when supported by the evidence. Leave decisions and missing evidence open for the Engineer.",
                  ]
                : []),
              ...(job.kind === "implement-finding"
                ? [
                    "Edit the assigned copy in the private job folder. Package sources are under package/ and pinned Skills are under skills/. Return only the approved package-relative or Skill-relative file changes, with previousHash (null for creation) and complete UTF-8 content (null for deletion). Include the fixture and observed test results. File changes to Badger belong in a separate platform defect report.",
                  ]
                : []),
              ...(job.kind === "verify-finding"
                ? [
                    "The package/ folder contains the verified candidate bytes. Exercise each acceptance example on the dispatched subjectHash. Record the actual fixture, environment, tool versions and evidence. Return the configured verifier's signed receipt when the assignment requires one.",
                  ]
                : []),
              ...(job.repair_feedback
                ? [
                    "Respond to the Engineer's feedback: " +
                      job.repair_feedback.reason,
                  ]
                : []),
            ]
          : []),
        "Use this interactive session for every drafting stage. Present the assessment, its suggested actions and questions in chat. The Engineer can choose a change, give a verbatim answer or explicitly defer a question to the UI. Only finish when the Engineer asks to hand off a ready draft. Signed approvals belong to people.",
        "Use job_assessment with since and a bounded waitSeconds when waiting for external work. A wait does not renew the lease. Submit saves progress. After a disconnect or expiry, read the current job and reclaim its latest revision in a fresh folder.",
        "This job is already claimed. Read job.json, context.json, output-schema.json, bounded inputs/ when present and the exact pinned files under skills/. Read result.json when present: it contains the latest saved suggestions, including changes made since any previous session. Never start from an old folder's copy. Write result.json in this new folder, then submit_job with workflowId, versionId, jobId and that folder. Keep this claim for follow-up changes and submit again as needed. When the Engineer asks to finish a ready draft, quote its assessmentHash in finish_job. release_job and disconnect give up ownership while preserving saved work. Thirty minutes without job activity expires the claim; background checks do not keep it alive. After any handover or expiry, list the current job and claim its latest revision into a new folder before continuing. Return the dashboard link.",
        ...(job.kind === "draft-plan"
          ? [
              "Skill Library script-effect attestations are advisory. A missing attestation alone is not a workflow prerequisite. Apply a stricter rule only with its specific approved authority.",
              "For a mandatory workflow prerequisite put prerequisite: {factId, statement} on its guardrail using the exact approved Dossier fact. A platform prerequisite can cite platformRule: verification.verifierPin or approvalRequirements when that binding exists on the Node.",
              "Use scoped Decision Nodes for mandatory human approvals. A Node can declare approvalRequirements with a Decision ID, approving choice ID and exact required Run or Cycle artifact IDs. Describe the acceptance condition while a checker is being built. Bind a trusted verifier's SHA-256 and public key in verification.verifierPin when the approved requirement calls for signed results and the reviewed inputs are available. Route missing checker code to package implementation and keep its evidence outstanding.",
            ]
          : []),
        ...(planRepair
          ? [
              "Read context.json at planRepair. Start from recovery.startingPlan when present, otherwise basePlan.plan. The base is the current saved Plan. Inspect every source report, preserve compatible changes, and resolve competing wording or structure using the pinned evidence. Never guess missing evidence.",
              "Submit one complete Plan and a resolutions object keyed by the following item IDs. For each item, explain the specific change and its Plan location, why existing coverage suffices, or which evidence is missing. Use addressed, already-covered or needs-evidence. Validate the combined Plan before finishing.",
              JSON.stringify(planRepairItems(planRepair)),
              ...(job.repair_feedback
                ? [
                    "Revise the latest saved result.json in response to the human review: " +
                      job.repair_feedback.reason,
                  ]
                : []),
            ]
          : []),
        ...(followUp
          ? [
              `Revise the approved plan in context.json at authoringFollowUp.basePlan.plan. It is bound to the approved dossier in planning.input. Use the findings in authoringFollowUp.findings and preserve the rest of the approved plan.\n\nRequired change\n${followUp.action.requirement}\n\nDrafting instructions\n${followUp.action.prompt}`,
            ]
          : []),
        ...(authoring
          ? [
              "For new findings use schemaVersion 2 and give each finding a disposition containing subject, route, target, authority, acceptance and optionally findingId from the handoff. Routes are implementation, verification, plan, lane, question, sources, dossier, proposal, and badger. Use implementation for workflow package code, and badger only for a platform defect. Plan edits quote an existing JSON pointer or insertion point in target and the exact change in fix. Keep optional Skill Library reviews advisory.",
              "If submit_job returns validation findings, correct the named artifacts and retry in this claim before finishing. For a repair job, read the requirement in context.json before repeating the earlier work.",
              "Read both the roleBriefPath and sharedBriefPath in the Authoring handoff. Address priorFindings when revising a result. On the Engineer's instruction, queue a lane finding's revision here with respond_to_finding and action revise-lane. The implement action also dispatches a lane finding on older connections. Claim the returned job and submit the revision against its current inputs.",
              ...(authoring.companion
                ? [
                    "For each active Node, include its generated contractMarkdown from authoring.companion.handoff.nodeContext in that Node's Guidance. Use responsibility.summary when the responsibility is an object, or the responsibility text when it is a string. The package writer is checked with the frozen workflow protocol and the accepted decision and recovery guides. Repair findings on the named files before handing off. Actual operator decisions and execution receipts are due in the Run.",
                  ]
                : []),
              "Use authoring.findingHistory for relevant earlier findings, reviewed work and verification evidence. Resolve historical citations through each observation’s evidenceFiles. Reference a continuing finding by ID. With the legacy report envelope, a BLOCKED result can use action.kind repair and an action.target of plan, sources, dossier or proposal.",
              ...(authoring.lane === "workflow-entry" ||
              authoring.lane === "skill-core"
                ? [
                    "For the Package writer, keep an operation's implementation, binding, and enforcement in scope for writing. Carry proof produced by the installed runner at execution as route verification, due run. Reuse the earlier finding ID and applicable evidence, and identify any changed inputs. A missing future receipt is a Run obligation. Complete the writer handoff with those obligations intact. Report an actual missing package guard or runner entry point separately with its evidence.",
                  ]
                : []),
              ...(job.kind === "review-vote" || combined
                ? [
                    "For a completed provider review, include review.voterEvidence with one actual vote in quick mode or three independent votes in full mode. Each vote has id, provider, model, inputHash, passed, findings and evidenceHash. Use the handoff's hashes.authoringInputHash. Hash all vote fields before adding evidenceHash with hashAuthoringReviewVoterEvidence, or SHA-256 of compact JSON with recursively sorted object keys. Record the actual provider session and its own findings. Carry inherited Run obligations in the lane findings.",
                    "Preserve each continuing verification finding's evidence deadline. For evidence due at a Run, use route verification and due run, retain the finding and list it under warnings. When these are the only obligations, return DONE with an approved package review. Give any missing package implementation or binding its own finding. Apply the workflow's recorded operator policy.",
                  ]
                : []),
              "Route a finding by the implementation that needs to change. Use a stage repair for a workflow rule, a revised draft for a lane-local correction, and action.kind bug with area handoff, generator, runtime, or host for a demonstrated Badger defect or missing capability. Include expected behavior, observed behavior and evidence. A hook filename alone does not determine ownership.",
              "For DONE_WITH_CONCERNS, give each finding an owner, evidence and a concrete fix or expected result. Use action.kind repair or bug when upstream work is needed. A minor check that needs the assembled package may name evaluationCheck assembled-package-check, workflow-runtime-certification, or mcp-runtime-certification and describe the expected evidence in fix. These checks cover only their documented scope. Required authoring evidence and domain-specific acceptance remain separate.",
            ]
          : []),
        ...(scaffolds.length
          ? [
              "Use these scaffolds for the inline Markdown artifacts. Keep the section headings as written and use the pinned evidence to fill each section. In recovery, explain how a fresh process reads persisted state, finds the current Node and next step, and preserves the blocked reason.",
              ...scaffolds,
            ]
          : []),
      ].join("\n\n"),
    ),
    job: target,
  };
}
