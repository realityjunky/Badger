import { describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import ts from "typescript";
import { createHash } from "node:crypto";
import { createWorkflowRuntime } from "../src/workflow-runtime/public.js";
import {
  runtimeOperations,
  scriptOperations,
  scriptInputSchema,
  scriptUsage,
  runRoutes,
  httpMethods,
  operationPath,
  requireOperationCompatibility,
} from "../src/operations.js";
import {
  agentOperations,
  humanOnlyOperationNames,
  operationInput,
  operationInventory,
  scriptOperationNames,
  httpOperationNames,
  hostOperationNames,
  workflowRuntimeOperationNames,
} from "../src/operations.js";

describe("operation registry", () => {
  it("accounts for every registry group and keeps human-only operations out of Agent tools", () => {
    expect(operationInventory.length).toBeGreaterThan(
      workflowRuntimeOperationNames.length +
        scriptOperationNames.length +
        httpOperationNames.length +
        hostOperationNames.length,
    );
    expect(new Set(operationInventory.map((op) => op.id)).size).toBe(
      operationInventory.length,
    );
    expect(humanOnlyOperationNames).toContain("answer-gate");
    for (const operation of operationInventory) {
      expect(operation.input).toBeDefined();
      expect(operation.output).toBeDefined();
      for (const field of [
        "capability",
        "permission",
        "compatibility",
        "authority",
        "redaction",
        "findings",
        "replay",
        "confirmation",
      ] as const)
        expect(operation[field]).toBeTruthy();
      if (operation.humanOnly) expect(operation.adapters).not.toContain("mcp");
    }
    for (const operation of Object.values(agentOperations)) {
      expect(operation.id).toMatch(/^mcp\./u);
      expect(operation.schemaRevision).toBe(1);
      expect(operation.adapters).toContain("mcp");
      expect(operation.permission).toBeTruthy();
      expect(operation.inputBytes).toBeGreaterThan(0);
      expect(operation.outputBytes).toBeGreaterThan(0);
      expect([
        "none",
        "explicit",
        "preview-digest",
        "deliver-only",
        "person-instruction",
      ]).toContain(operation.confirmation);
    }
  });

  it("covers every Creator and host CLI command", () => {
    const creator = readFileSync(
      new URL("../src/cli.ts", import.meta.url),
      "utf8",
    );
    const hosts = readFileSync(
      new URL("../../hosts/src/cli.ts", import.meta.url),
      "utf8",
    );
    const commands = [
      ...creator.matchAll(/(\w+)\s*\.command\("([^ "]+)/gu),
    ].map((match) =>
      match[1] === "createProgram" ? `create.${match[2]}` : match[2],
    );
    expect(
      operationInventory
        .filter((operation) => operation.id.startsWith("cli."))
        .map((operation) => operation.id.slice(4))
        .sort(),
    ).toEqual(commands.sort());
    expect(new Set(hostOperationNames)).toEqual(
      new Set(
        [...hosts.matchAll(/action === "([a-z-]+)"/gu)].map(
          (match) => match[1],
        ),
      ),
    );
  });

  it("covers the live methods and the commands shipped in the frozen scripts", () => {
    expect(Object.keys(runtimeOperations).sort()).toEqual(
      Object.keys(createWorkflowRuntime()).sort(),
    );
    for (const [file, digest] of Object.entries({
      state: "2d808dd048bf734dfa02925464865adec32462c94be067863207680e95c83464",
      guard: "1c972deb5d572aa5a8eb5ad4ae6066b0d556c28f9865fcc19ad84c48433adbd5",
      handoff:
        "5c0f8e8c7fcc8acb42e7a527f859dc38c8aa601927d42b1f920f6c40ec0a4665",
      runtime:
        "1c83b9b69471be3928c2631f692315addd0f8d3b6bd24e2295c27524d13369f2",
    })) {
      const bytes = readFileSync(
        new URL("../assets/runtime/workflow-" + file + ".mjs", import.meta.url),
        "utf8",
      ).replace(/\r\n/g, "\n");
      expect(createHash("sha256").update(bytes).digest("hex")).toBe(digest);
      if (file === "state" || file === "guard") {
        const commands = new Set(
          [...bytes.matchAll(/command [!=]== "([a-z-]+)"/gu)].map(
            (match) => match[1],
          ),
        );
        expect(commands).toEqual(
          new Set(
            Object.values(scriptOperations)
              .filter((entry) => entry.file === file)
              .map((entry) => entry.command),
          ),
        );
      }
    }
    expect(scriptUsage("record")).toEqual(
      "node scripts/workflow-state.mjs record",
    );
  });
  it("shares the normalized machine schema and refuses incompatible peers", () => {
    const valid = { actionId: "one", status: "succeeded", summary: "ok" };
    expect(scriptInputSchema("record")).toEqual(scriptInputSchema("exit"));
    for (const submission of [
      valid,
      { ...valid, kind: "decision" },
      { ...valid, revision: -1 },
      { ...valid, reviewer: "self" },
      { ...valid, routing: { target: 1 } },
    ]) {
      const parsed = agentOperations.submit.input.safeParse({
        runId: "run",
        projectRoot: "/tmp",
        submission,
      });
      for (const op of [
        scriptOperations.record,
        scriptOperations.exit,
        scriptOperations.verifyAndRecord,
      ]) {
        expect(op.input.safeParse(submission).success).toBe(
          submission === valid,
        );
        expect(op.input.safeParse(submission).success).toBe(parsed.success);
      }
    }
    expect(() =>
      requireOperationCompatibility(agentOperations.submit, {
        contractVersion: 1,
        capabilities: ["reports"],
      }),
    ).toThrow("Runtime Contract");
    expect(() =>
      requireOperationCompatibility(agentOperations.submit, undefined),
    ).not.toThrow();
  });
  it("preserves HEAD, explicit confirmation and path encoding", () => {
    expect(httpMethods("/api/v1/runs/run", "runs")).toBe("GET, HEAD, POST");
    expect(httpMethods("/api/v1/runs/run/access", "runs")).toBe("GET, HEAD");
    expect(httpMethods("/api/v1/runs/run/events/g/answer", "runs")).toBeNull();
    const path = operationPath(runRoutes.answer, {
      runId: "a/b",
      gateId: "gate",
    });
    expect(path).toBe("/runs/a%2Fb/gates/gate/answer");
    expect(httpMethods("/api/v1" + path, "runs")).toBe("POST");
    expect(runRoutes.answer.input.safeParse({ choiceId: "ok" }).success).toBe(
      false,
    );
  });
  it("rejects malformed and oversized inputs before an adapter runs", () => {
    const submit = agentOperations.submit;
    expect(() =>
      operationInput(submit, {
        projectRoot: "x",
        runId: "r",
        submission: { actionId: "a", status: "succeeded", summary: "ok" },
      }),
    ).not.toThrow();
    expect(() =>
      operationInput(submit, {
        projectRoot: "x",
        runId: "r",
        submission: {
          actionId: "a",
          status: "succeeded",
          summary: "ok",
          unexpected: true,
        },
      }),
    ).toThrow();
    expect(() =>
      operationInput(submit, {
        projectRoot: "x",
        runId: "r",
        submission: {
          actionId: "a",
          status: "succeeded",
          summary: "x".repeat(50_001),
        },
      }),
    ).toThrow();
  });
});

describe("public export surface", () => {
  it("keeps the operations and types facades exporting the recorded names", () => {
    const exportedNames = (name: string): string[] => {
      const file = fileURLToPath(new URL("../src/" + name, import.meta.url));
      const program = ts.createProgram([file], {
        module: ts.ModuleKind.NodeNext,
        moduleResolution: ts.ModuleResolutionKind.NodeNext,
        skipLibCheck: true,
        types: [],
      });
      const checker = program.getTypeChecker();
      const source = program.getSourceFile(file);
      const module = source && checker.getSymbolAtLocation(source);
      if (!module) throw new Error("Cannot inspect " + file);
      return checker
        .getExportsOfModule(module)
        .map((symbol) => symbol.name)
        .sort();
    };
    const operations = [
      "AgentArguments",
      "AgentOperationName",
      "OperationAdapter",
      "OperationAuthority",
      "OperationConfirmation",
      "OperationContract",
      "OperationInventoryEntry",
      "OperationProfile",
      "OperationReplay",
      "TRIAL_RUN_BOUNDS",
      "TrialExpectation",
      "TrialFixture",
      "TrialRunReport",
      "TrialRunReportContent",
      "admissionObservation",
      "agentOperations",
      "apiOperations",
      "dashboardRecords",
      "hostConfirmationSchema",
      "hostOperationNames",
      "hostOperations",
      "hostTargetSchema",
      "httpMethods",
      "httpOperation",
      "httpOperationNames",
      "httpOperations",
      "humanOnlyOperationNames",
      "installationScopes",
      "mcpResultBytes",
      "operationHosts",
      "operationInput",
      "operationInventory",
      "operationPath",
      "requireOperationCompatibility",
      "runRoutes",
      "runtimeOperations",
      "scriptInputSchema",
      "scriptOperationNames",
      "scriptOperations",
      "scriptUsage",
      "serviceResponses",
      "trialFixtureSchema",
      "trialRunReportHash",
      "trialRunReportSchema",
      "validateTrialRunReport",
      "workflowRoutes",
      "workflowRuntimeOperationNames",
    ];
    const types = [
      "ArtifactExternalRoot",
      "ArtifactSchema",
      "Binding",
      "BindingInput",
      "BindingOperation",
      "CompositeReadiness",
      "CreatorDraftClassification",
      "CreatorIntent",
      "CreatorState",
      "CreatorStatus",
      "DecisionScalar",
      "DecisionScalarType",
      "Enforcement",
      "EvalReport",
      "EvidenceSchema",
      "FactoryPlan",
      "FactoryProposal",
      "GeneratedPackageFile",
      "GeneratedPackageFileOwner",
      "Guardrail",
      "MappedHandoffs",
      "NodeKind",
      "NodeOperation",
      "NodePatch",
      "NodeProtocol",
      "NodeTemplate",
      "NormalizedWorkflow",
      "OutputSchema",
      "PhaseHandoffs",
      "PublicationReadinessEvidence",
      "ReadinessSection",
      "SKILL_SCRIPT_SIDE_EFFECTS",
      "ScriptEffectRevisionBinding",
      "SkillCandidate",
      "SkillScriptSideEffect",
      "SkillScriptSideEffects",
      "SkillSource",
      "SkillSourceDeclaration",
      "SkillSourceFile",
      "SkillSourceManifest",
      "TransitionCondition",
      "UpgradeMigrationDecision",
      "UpgradeMigrationDecisionKind",
      "UpgradeMigrationManifest",
      "UpgradeSourceEvidence",
      "UpgradeSourceFileEvidence",
      "ValidationKind",
      "WORKFLOW_RUNTIME_DURABILITY_NEGATIVE_CASES",
      "WORKFLOW_RUNTIME_PHASE3_NEGATIVE_CASES",
      "WORKFLOW_RUNTIME_PHASE4_NEGATIVE_CASES",
      "WORKFLOW_RUNTIME_REVISIONED_NEGATIVE_CASES",
      "WorkflowApprovalRequirement",
      "WorkflowArtifactId",
      "WorkflowArtifactLifetime",
      "WorkflowArtifactPath",
      "WorkflowArtifactProducer",
      "WorkflowArtifactReceipt",
      "WorkflowArtifactSelection",
      "WorkflowArtifactVersion",
      "WorkflowArtifactVersionId",
      "WorkflowCheckerCase",
      "WorkflowCheckerObservation",
      "WorkflowCheckerOutcome",
      "WorkflowContentSnapshotCapture",
      "WorkflowContentSnapshotEntry",
      "WorkflowContentSnapshotFallback",
      "WorkflowContentSnapshotFallbackReason",
      "WorkflowContentSnapshotLimits",
      "WorkflowContentSnapshotManifest",
      "WorkflowContentSnapshotOmission",
      "WorkflowContentSnapshotOmissionOverflow",
      "WorkflowContentSnapshotOmissionReason",
      "WorkflowContentSnapshotOrigin",
      "WorkflowContentSnapshotPolicy",
      "WorkflowContentSnapshotProvider",
      "WorkflowContentSnapshotReference",
      "WorkflowCycleDefinition",
      "WorkflowCycleRepeatTransition",
      "WorkflowDecisionChoice",
      "WorkflowDecisionChoiceSummary",
      "WorkflowDecisionDefinition",
      "WorkflowDecisionInputField",
      "WorkflowDecisionInputSchema",
      "WorkflowDecisionReceipt",
      "WorkflowDecisionScope",
      "WorkflowDecisionScopeEntry",
      "WorkflowDecisionScopeReference",
      "WorkflowDecisionScopeSelection",
      "WorkflowDecisionScopeSelectionReference",
      "WorkflowDecisionScopeSnapshot",
      "WorkflowDurabilityBounds",
      "WorkflowDurabilityCapability",
      "WorkflowDurabilityProfile",
      "WorkflowDurabilitySchemaVersions",
      "WorkflowEvidenceBinding",
      "WorkflowExecutionEvidence",
      "WorkflowFinalizationCleanup",
      "WorkflowFinalizationCleanupEntry",
      "WorkflowFinalizationCleanupStatus",
      "WorkflowFinalizationConfirmationPolicy",
      "WorkflowFinalizationConfirmationRecord",
      "WorkflowFinalizationDefinition",
      "WorkflowFinalizationEvent",
      "WorkflowFinalizationMaterialIdentity",
      "WorkflowFinalizationMoveOperation",
      "WorkflowFinalizationOperation",
      "WorkflowFinalizationOperationKind",
      "WorkflowFinalizationOperationReceipt",
      "WorkflowFinalizationPendingConfirmation",
      "WorkflowFinalizationPlannedOperation",
      "WorkflowFinalizationPreview",
      "WorkflowFinalizationReceipt",
      "WorkflowFinalizationReceiptReference",
      "WorkflowFinalizationRemoveOperation",
      "WorkflowFinalizationRoot",
      "WorkflowFinalizationState",
      "WorkflowFinalizationStatus",
      "WorkflowFinalizationSubmission",
      "WorkflowFinalizationWriteOperation",
      "WorkflowGitSnapshotEvidence",
      "WorkflowGitSnapshotMetadata",
      "WorkflowGitSnapshotSelection",
      "WorkflowGitSnapshotSelectionStream",
      "WorkflowInput",
      "WorkflowLocalChecker",
      "WorkflowMcpCertificationEvidence",
      "WorkflowPhysicalSnapshotSelection",
      "WorkflowPhysicalSnapshotSelectionStream",
      "WorkflowProtocol",
      "WorkflowProtocolCapabilities",
      "WorkflowProtocolCapability",
      "WorkflowRationalePolicy",
      "WorkflowRepairAutomaticOperation",
      "WorkflowRepairChoice",
      "WorkflowRepairChoiceInput",
      "WorkflowRepairDecisionOutcome",
      "WorkflowRepairDecisionRecord",
      "WorkflowRepairDisposition",
      "WorkflowRepairEpisodeState",
      "WorkflowRepairFailureRecord",
      "WorkflowRepairFailureSignature",
      "WorkflowRepairHistoryRecord",
      "WorkflowRepairOutcome",
      "WorkflowRepairOverridePolicy",
      "WorkflowRepairOverrideRecord",
      "WorkflowRepairPendingDecision",
      "WorkflowRepairPolicy",
      "WorkflowReturnCheckpoint",
      "WorkflowReviewerAttestation",
      "WorkflowReviewerPolicy",
      "WorkflowRoute",
      "WorkflowRouting",
      "WorkflowRoutingCondition",
      "WorkflowRoutingConjunction",
      "WorkflowRoutingField",
      "WorkflowRoutingPredicate",
      "WorkflowRuntimeArtifactReceiptCertificationEvidence",
      "WorkflowRuntimeCertificationEvidence",
      "WorkflowRuntimeDurabilityCertificationEvidence",
      "WorkflowRuntimeDurabilityNegativeCase",
      "WorkflowRuntimeIdentityEvidence",
      "WorkflowRuntimePhase3CertificationEvidence",
      "WorkflowRuntimePhase3IdentityEvidence",
      "WorkflowRuntimePhase3NegativeCase",
      "WorkflowRuntimePhase4CertificationEvidence",
      "WorkflowRuntimePhase4NegativeCase",
      "WorkflowRuntimeRevisionedCertificationEvidence",
      "WorkflowRuntimeRevisionedIdentityEvidence",
      "WorkflowRuntimeRevisionedNegativeCase",
      "WorkflowTransition",
      "WorkflowVerificationArtifactReference",
      "WorkflowVerificationEvidence",
      "WorkflowVerificationKind",
      "WorkflowVerificationPolicy",
      "WorkflowVerificationReceipt",
      "WorkflowVerificationReceiptProposal",
      "WorkflowVerificationReceiptReference",
      "WorkflowVerificationRequirement",
      "WorkflowVerificationStatus",
      "WorkflowVerificationSubmission",
      "WorkflowVerifierPin",
    ];
    expect(exportedNames("operations.ts")).toEqual(operations);
    expect(exportedNames("types.ts")).toEqual(types);
  });
});
