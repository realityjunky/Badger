import {
  parseFindingDisposition,
  type AuthoringLaneFinding,
  type FindingDisposition,
  type FindingVerifierBinding,
  type PackageImplementationFile,
  type PackageSnapshot,
} from "@realityjunky/badger";
import { RequestError } from "../http/errors.js";
import type { DraftingJobRow } from "../drafting/jobs.js";
import type { DraftResult } from "../drafting/schema.js";

export interface FindingWorkContext {
  verificationPackage?: PackageSnapshot;
  sourcePin?: {
    skillId: string;
    hash: string;
    purpose: "source" | "upgrade-source";
    revision: number;
  };
  prerequisiteEvidence?: {
    id: string;
    hash: string;
    jobId: string;
    result: DraftResult | null;
  }[];
  verifier?: FindingVerifierBinding;
  verifierProtocolHash?: string;
  findingIds: string[];
  basisHash: string;
  subjectHash: string;
  tasks: {
    id: string;
    problem: string;
    disposition: FindingDisposition | null;
    workRevision: number;
    targetHash: string | null;
  }[];
  observations: Observation[];
  files: { path: string; hash: string; text: string }[];
  packageFiles: (PackageImplementationFile & { hash: string })[];
}
export interface FindingRow {
  id: string;
  subject_key: string;
  work_revision: number;
  problem: string;
  disposition: FindingDisposition | null;
  revision: number;
  reviewed: boolean;
  dismissal: string | null;
  adopted_hash: string | null;
  verified_hash: string | null;
  verified_protocol_hash: string | null;
  verified_requirement_hash: string | null;
  candidate_source_hash: string | null;
}
export interface Observation {
  id: string;
  job_id: string;
  package_id: string;
  lane: string;
  result_hash: string;
  ordinal: number;
  finding: AuthoringLaneFinding;
  evidenceFiles?: { originalPath: string; path: string; hash: string }[];
  unavailableInputs?: string[];
  priorRepairs?: {
    jobId: string;
    planVersionId: string;
    status: string;
    explanation: string;
  }[];
}
export interface WorkRow {
  source_candidate?:
    | (NonNullable<FindingWorkContext["sourcePin"]> & { candidateHash: string })
    | null;
  id: string;
  kind: DraftingJobRow["kind"];
  status: DraftingJobRow["status"];
  revision: number;
  result: DraftResult | null;
  basis_hash: string;
  subject_hash: string;
  finding_ids: string[];
  feedback: DraftingJobRow["repair_feedback"];
}

export function checkedDisposition(value: unknown) {
  try {
    return parseFindingDisposition(value);
  } catch (error) {
    throw new RequestError(400, String(error));
  }
}
