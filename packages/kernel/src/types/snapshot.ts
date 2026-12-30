export type WorkflowContentSnapshotProvider = "physical-tree" | "git";
export type WorkflowContentSnapshotOrigin = "explicit";

export type WorkflowContentSnapshotFallbackReason =
  "git-metadata-unavailable" | "git-provider-error" | "git-nested-repository";

export type WorkflowContentSnapshotOmissionReason =
  | "file-size"
  | "file-count"
  | "total-size"
  | "manifest-size"
  | "changed-during-read"
  | "unreadable"
  | "non-regular"
  | "duration"
  | "physical-enumeration-limit"
  | "physical-selection-changed"
  | "deleted"
  | "git-enumeration-limit"
  | "git-selection-changed"
  | "git-metadata-unavailable"
  | "git-provider-error"
  | "git-nested-repository";

export interface WorkflowContentSnapshotLimits {
  maxFiles: number;
  maxFileBytes: number;
  maxTotalBytes: number;
  maxManifestBytes: number;
  maxVisitedNodes: number;
  maxDurationMs: number;
  maxOmissionEntries: number;
}

export interface WorkflowContentSnapshotPolicy {
  schemaVersion: 1;
  provider: WorkflowContentSnapshotProvider;
  fallback?: "physical-tree";
  include: string[];
  exclude: string[];
  limits: WorkflowContentSnapshotLimits;
  hash: string;
}

export interface WorkflowPhysicalSnapshotSelectionStream {
  hash: string;
  visitedNodeCount: number;
  recordCount: number;
  storedRecordCount: number;
  encodedBytes: number;
  overflow: boolean;
  unstable: boolean;
}

export interface WorkflowPhysicalSnapshotSelection {
  schemaVersion: 1;
  status: "overflow" | "changed" | "overflow-and-changed";
  before: WorkflowPhysicalSnapshotSelectionStream;
  after: WorkflowPhysicalSnapshotSelectionStream;
}

export interface WorkflowGitSnapshotSelectionStream {
  hash: string;
  indexHash: string | null;
  workingTreeHash: string | null;
  visitedNodeCount: number;
  recordCount: number;
  storedRecordCount: number;
  encodedBytes: number;
  outputBytes: number;
  durationMs: number;
  overflow: boolean;
  unstable: boolean;
}

export interface WorkflowGitSnapshotSelection {
  schemaVersion: 1;
  status: "stable" | "overflow" | "changed" | "overflow-and-changed";
  before: WorkflowGitSnapshotSelectionStream;
  after: WorkflowGitSnapshotSelectionStream;
}

export interface WorkflowGitSnapshotMetadata {
  head: string | null;
  index: string | null;
  workingTree: string | null;
}

export interface WorkflowGitSnapshotEvidence {
  schemaVersion: 1;
  status: "available" | "unavailable" | "error" | "nested-repository";
  before: WorkflowGitSnapshotMetadata;
  after: WorkflowGitSnapshotMetadata;
  diagnostics: string[];
}

export interface WorkflowContentSnapshotFallback {
  from: "git";
  to: "physical-tree";
  reason: WorkflowContentSnapshotFallbackReason;
}

export interface WorkflowContentSnapshotCapture {
  provider: WorkflowContentSnapshotProvider;
  requestedProvider?: WorkflowContentSnapshotProvider;
  fallback?: WorkflowContentSnapshotFallback;
  physicalSelection?: WorkflowPhysicalSnapshotSelection;
  gitSelection?: WorkflowGitSnapshotSelection;
  gitEvidence?: WorkflowGitSnapshotEvidence;
}

export interface WorkflowContentSnapshotEntry {
  path: string;
  hash: string;
  size: number;
  type: "file";
}

export interface WorkflowContentSnapshotOmission {
  path: string;
  size: number | null;
  type: "file" | "directory" | "other";
  reason: WorkflowContentSnapshotOmissionReason;
}

export interface WorkflowContentSnapshotOmissionOverflow {
  ref: string;
  hash: string;
  count: number;
}

export interface WorkflowContentSnapshotManifest {
  schemaVersion: 1;
  kind: "workflow-content-snapshot";
  origin: WorkflowContentSnapshotOrigin;
  capture: WorkflowContentSnapshotCapture;
  createdAt: string;
  complete: boolean;
  policy: WorkflowContentSnapshotPolicy;
  limits: WorkflowContentSnapshotLimits;
  entries: WorkflowContentSnapshotEntry[];
  omitted: WorkflowContentSnapshotOmission[];
  omittedCount: number;
  omissionOverflow?: WorkflowContentSnapshotOmissionOverflow;
}

export interface WorkflowContentSnapshotReference {
  schemaVersion: 1;
  kind: "workflow-content-snapshot-reference";
  hash: string;
  path: string;
  provider: WorkflowContentSnapshotProvider;
  complete: boolean;
}
