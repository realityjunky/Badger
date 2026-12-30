import type { SemanticDossier } from "../factory/questionnaire.js";
import type {
  AuthoringCrossValidationResult,
  AuthoringReviewResult,
  AuthoringStateSummary,
} from "../authoring/types.js";
import type { WorkflowRuntimeCertificationEvidence } from "./eval.js";
import type {
  CreatorIntent,
  WorkflowInput,
  WorkflowProtocol,
} from "./workflow.js";

export const SKILL_SCRIPT_SIDE_EFFECTS = [
  "none",
  "local-writes",
  "network",
  "scheduler-submission",
  "installs",
] as const;

export type SkillScriptSideEffect = (typeof SKILL_SCRIPT_SIDE_EFFECTS)[number];

export type SkillScriptSideEffects = SkillScriptSideEffect[] | "undeclared";

export interface SkillSourceFile {
  path: string;
  bytes: number;
  hash: string;
}

export interface SkillSource {
  name: string;
  root: string;
  origin: "explicit";
  description: string;
  skillMd: string;
  references: Array<{ path: string; contentHash: string }>;
  scripts: Array<{ path: string; sideEffects: SkillScriptSideEffects }>;
  inventory: SkillSourceFile[];
  hash: string;
  effectDeclaration?: ScriptEffectRevisionBinding;
}

export interface ScriptEffectRevisionBinding {
  skillId: string;
  sourceHash: string;
  revision: number;
  hash: string;
}

export interface SkillSourceDeclaration {
  name: string;
  location: string;
  scripts?: Record<string, SkillScriptSideEffect | SkillScriptSideEffect[]>;
  effectDeclaration?: ScriptEffectRevisionBinding;
}

export interface SkillSourceManifest {
  schemaVersion: 1;
  sources: SkillSourceDeclaration[];
}

export type UpgradeSourceFileEvidence = SkillSourceFile;

export interface UpgradeSourceEvidence {
  schemaVersion: 1;
  kind: "badger-upgrade-source";
  root: string;
  hash: string;
  files: UpgradeSourceFileEvidence[];
}

export type UpgradeMigrationDecisionKind = "retained" | "replaced" | "wrapped";

export interface UpgradeMigrationDecision {
  sourcePath: string;
  preservedPath: string;
  destinationPath: string;
  sourceHash: string;
  decision: UpgradeMigrationDecisionKind;
  reason: string;
}

export interface UpgradeMigrationManifest {
  schemaVersion: 1;
  kind: "badger-upgrade-migration";
  sourceRoot: string;
  sourceHash: string;
  files: UpgradeSourceFileEvidence[];
  decisions: UpgradeMigrationDecision[];
  preservedAt: "scaffold" | "assembled";
}

export interface SkillCandidate {
  name: string;
  status: "available" | "missing" | "invalid" | "unsafe" | "ambiguous";
  sources: SkillSource[];
  blockers?: string[];
}

export type GeneratedPackageFileOwner = "auto" | "authored" | "source";

export interface GeneratedPackageFile {
  path: string;
  bytes: number;
  sha256: string;
  owner: GeneratedPackageFileOwner;
}

export interface FactoryPlan {
  schemaVersion: 1;
  goal: string;
  skillCreatorIntent: CreatorIntent;
  skillSources: SkillSourceDeclaration[];
  workflow: WorkflowInput;
  sourceRoot?: string;
  artifactRoot?: string;
  defaultLocale: "en";
  semanticDossier?: SemanticDossier;
}

export interface FactoryProposal {
  schemaVersion: 1;
  name: string;
  goal: string;
  intent: CreatorIntent;
  planHash: string;
  proposalHash: string;
  workflow: WorkflowProtocol;
  candidates: SkillCandidate[];
  blockers: string[];
  warnings: string[];
  canInitialize: boolean;
  sourceRoot?: string;
  upgradeSource?: UpgradeSourceEvidence;
  semanticDossierHash?: string;
  semanticDossier?: SemanticDossier;
}

export type CreatorStatus =
  "draft" | "generated" | "evaluated" | "review-approved" | "published";

export type CreatorDraftClassification =
  "uninitialized" | "legacy-scaffold-only" | "authoring-required";

export interface ReadinessSection {
  state: "blocked" | "ready";
  blockers: string[];
  warnings: string[];
  evidence: Record<string, string>;
  hashes: Record<string, string | null>;
  review?: AuthoringReviewResult;
}

export interface CompositeReadiness {
  state: "blocked" | "reviewable" | "publishable";
  blockers: string[];
  warnings: string[];
  evidence: Record<string, string>;
  hashes: Record<string, string | null>;
  authoring: ReadinessSection;
  runtime: ReadinessSection;
  publication: ReadinessSection;
}

export interface PublicationReadinessEvidence {
  packageHash: string;
  sourceEvidenceHash: string | null;
  authoringInputHash: string | null;
  authoredMaterialHash: string | null;
  assembledPackageHash: string | null;
  authoringReviewHash: string | null;
  evaluationHash: string | null;
  evaluationReportHash: string | null;
  runtimeEvidenceHash: string | null;
  readinessHash: string;
}

export type MappedHandoffs = "transitions" | "transitions-v2";

export interface CreatorState {
  schemaVersion: 1;
  /** Host-owned namespace; standalone projects use .badger. */
  stateNamespace?: string;
  name: string;
  status: CreatorStatus;
  projectRoot: string;
  planPath: string;
  planHash: string;
  draftPath: string;
  currentHash: string | null;
  candidates: SkillCandidate[];
  confirmedProposal?: FactoryProposal;
  generated?: {
    mappedHandoffs?: MappedHandoffs;
    findingLineage?: string;
    implementationFiles?: import("../authoring/findings.js").PackageImplementationFile[];
    packageRoot: string;
    protocolPath: string;
    evalPath: string;
    authoringPlanPath?: string;
    scaffoldHash?: string;
    sourceRoot?: string;
    sourceHash?: string;
    assembledPackageHash?: string;
    inventory?: GeneratedPackageFile[];
    sourceEvidencePath?: string;
    sourceEvidence?: UpgradeMigrationManifest;
  };
  eval?: {
    hash: string;
    passed: boolean;
    resultPath: string;
    authoringCrossValidation?: AuthoringCrossValidationResult;
    runtime?: WorkflowRuntimeCertificationEvidence;
  };
  authoring?: AuthoringStateSummary;
  review?: {
    hash: string;
    decision: "approved" | "rejected";
    reviewer: string;
    at: string;
    readiness?: PublicationReadinessEvidence;
    readinessHash?: string;
    approvalHash?: string;
  };
  published?: { hash: string; path: string; at: string };
}
