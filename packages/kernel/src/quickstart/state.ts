import { execFileSync } from "node:child_process";
import { promises as fs } from "node:fs";
import path from "node:path";
import { checkSkillSources } from "../skill/find.js";
import type { SkillSourceDeclaration } from "../types.js";
import { atomicWrite, sha256 } from "../util.js";

export const CREATE_DIR = ".badger/create";
export const CREATE_STATE_PATH = ".badger/create/state.json";
export const CREATE_PROMPTS_DIR = ".badger/create/prompts";
export const CREATE_PLAN_PATH = ".badger/create/plan.json";
export const CREATE_AUTHORING_DIR = ".badger/create/authoring";

export type CreatePhase =
  | "started"
  | "initialized"
  | "scaffolded"
  | "authoring"
  | "authored"
  | "assembled"
  | "evaluated"
  | "approved"
  | "published"
  | "installed";

export type ReportedPhase = CreatePhase | "planned";

export const PHASE_ORDER: Record<CreatePhase, number> = {
  started: 0,
  initialized: 1,
  scaffolded: 2,
  authoring: 3,
  authored: 4,
  assembled: 5,
  evaluated: 6,
  approved: 7,
  published: 8,
  installed: 9,
};

export interface CreateDocument {
  path: string;
  source: string;
  hash: string;
}

export interface CreateSkill {
  name: string;
  location: string;
  hash: string | null;
}

export interface CreateHashes {
  planHash?: string | null;
  proposalHash?: string | null;
  creatorStateHash?: string | null;
  generatedPackageHash?: string | null;
  authoringSessionRevision?: number | null;
  assembledPackageHash?: string | null;
  evaluationReportHash?: string | null;
  reviewHash?: string | null;
  publicationHash?: string | null;
  installDigest?: string | null;
}

export interface CreateConfirmation {
  phase: string;
  at: string;
  by: string;
  digest: string;
}

export interface CreateLaneRecord {
  lane: string;
  file: string;
  fileHash: string;
  expectedRevision: number;
  revision: number;
  result: unknown;
}

export interface CreateInstallRecord {
  host: string;
  scope: string;
  digest: string;
  at: string;
  result: unknown;
}

export interface CreateState {
  schemaVersion: 1;
  name: string;
  locale: string;
  phase: CreatePhase;
  planFile: string;
  documents: CreateDocument[];
  skills: CreateSkill[];
  sourceRoots: string[];
  hashes: CreateHashes;
  confirmations: CreateConfirmation[];
  results: Record<string, unknown>;
  records: Record<string, CreateLaneRecord>;
  install?: CreateInstallRecord;
}

export interface CreateCommands {
  preview: string | null;
  confirm: string | null;
}

export interface CreateNextInfo {
  phase: ReportedPhase;
  action: string;
  promptPath: string | null;
  outputPath: string | null;
  blockers: string[];
  commands: CreateCommands;
}

export function createStateFile(root: string): string {
  return path.join(root, CREATE_STATE_PATH);
}

export function createPromptsDirectory(root: string): string {
  return path.join(root, CREATE_PROMPTS_DIR);
}

export function createPromptRelativePath(file: string): string {
  return `${CREATE_PROMPTS_DIR}/${file}`;
}

export function createPromptFile(root: string, file: string): string {
  return path.join(createPromptsDirectory(root), file);
}

export function createLaneOutputRelativePath(lane: string): string {
  return `${CREATE_AUTHORING_DIR}/${lane}.json`;
}

export function relativeProjectPath(root: string, value: string): string {
  const resolvedRoot = path.resolve(root);
  const resolved = path.resolve(value);
  const relative = path.relative(resolvedRoot, resolved);
  if (relative === "" || relative.startsWith("..") || path.isAbsolute(relative))
    return resolved.replaceAll("\\", "/");
  return relative.replaceAll("\\", "/");
}

export async function resolveInputPath(
  root: string,
  value: string,
): Promise<string> {
  if (path.isAbsolute(value)) return path.resolve(value);
  const inProject = path.resolve(root, value);
  try {
    await fs.access(inProject);
    return inProject;
  } catch {
    // Fall through to the current working directory.
  }
  const inCwd = path.resolve(process.cwd(), value);
  try {
    await fs.access(inCwd);
    return inCwd;
  } catch {
    return inProject;
  }
}

export async function readCreateState(root: string): Promise<CreateState> {
  let text: string;
  try {
    text = await fs.readFile(createStateFile(root), "utf8");
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === "ENOENT")
      throw new Error(
        `No create project at ${path.resolve(root)}. Run "badger create start --project <dir> --document <file>" first.`,
      );
    throw error;
  }
  let value: unknown;
  try {
    value = JSON.parse(text);
  } catch (error) {
    throw new Error(
      `Invalid create state at ${createStateFile(root)}: ${
        error instanceof Error ? error.message : String(error)
      }`,
    );
  }
  if (
    !value ||
    typeof value !== "object" ||
    (value as { schemaVersion?: unknown }).schemaVersion !== 1 ||
    typeof (value as { name?: unknown }).name !== "string" ||
    typeof (value as { locale?: unknown }).locale !== "string" ||
    typeof (value as { phase?: unknown }).phase !== "string" ||
    typeof (value as { planFile?: unknown }).planFile !== "string" ||
    !Array.isArray((value as { documents?: unknown }).documents) ||
    !Array.isArray((value as { skills?: unknown }).skills) ||
    !Array.isArray((value as { confirmations?: unknown }).confirmations)
  )
    throw new Error(
      `Invalid create state at ${createStateFile(root)}: expected schemaVersion 1`,
    );
  const state = value as CreateState;
  state.sourceRoots ??= [];
  state.hashes ??= {};
  state.results ??= {};
  state.records ??= {};
  return state;
}

export async function readCreateStateOptional(
  root: string,
): Promise<CreateState | null> {
  try {
    await fs.access(createStateFile(root));
  } catch {
    return null;
  }
  return readCreateState(root);
}

export async function writeCreateState(
  root: string,
  state: CreateState,
): Promise<void> {
  await atomicWrite(
    createStateFile(root),
    JSON.stringify(state, null, 2) + "\n",
  );
}

export function resolveIdentity(root: string, explicit?: string): string {
  if (explicit !== undefined && explicit.trim()) return explicit.trim();
  try {
    const name = execFileSync("git", ["config", "user.name"], {
      cwd: root,
      encoding: "utf8",
      stdio: ["ignore", "pipe", "ignore"],
    }).trim();
    if (name) return name;
  } catch {
    // Fall through to the environment identity.
  }
  for (const key of ["USER", "USERNAME", "LOGNAME"]) {
    const value = process.env[key]?.trim();
    if (value) return value;
  }
  return "local-user";
}

export async function sha256File(file: string): Promise<string> {
  return sha256(await fs.readFile(file));
}

export interface CheckedSkill {
  name: string;
  location: string;
  status: string;
  hash: string | null;
  blockers: string[];
}

export async function checkCreateSkills(
  root: string,
  state: Pick<CreateState, "skills" | "sourceRoots">,
): Promise<CheckedSkill[]> {
  if (!state.skills.length) return [];
  const sources: SkillSourceDeclaration[] = state.skills.map((skill) => ({
    name: skill.name,
    location: skill.location,
  }));
  const candidates = await checkSkillSources({
    projectRoot: root,
    sources,
    roots: state.sourceRoots ?? [],
  });
  return state.skills.map((skill) => {
    const candidate = candidates.find((item) => item.name === skill.name);
    const source = candidate?.sources[0];
    return {
      name: skill.name,
      location: skill.location,
      status: candidate?.status ?? "missing",
      hash: source?.hash ?? null,
      blockers: candidate?.blockers ?? [],
    };
  });
}

export function isHash(value: unknown): value is string {
  return typeof value === "string" && /^[a-f0-9]{64}$/u.test(value);
}

export function phaseAtLeast(
  state: Pick<CreateState, "phase">,
  phase: CreatePhase,
): boolean {
  return PHASE_ORDER[state.phase] >= PHASE_ORDER[phase];
}
