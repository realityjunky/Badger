import { createHash } from "node:crypto";
import {
  canonicalHash,
  validatePackageImplementationFiles,
  type PackageFileChange,
  type PackageImplementationFile,
} from "@realityjunky/badger";
import type { Queryable } from "./database/database.js";
import type { DraftingJobRow } from "./drafting/jobs.js";
import { RequestError } from "./http/errors.js";

type Origin = { revision: number } | { jobId: string };

export async function readImplementation(tx: Queryable, versionId: string) {
  const { rows: indexedFiles } = await tx.query<
    PackageImplementationFile & { hash: string }
  >(
    "select path,content,hash from package_implementation_files where workflow_version_id=$1 order by path",
    [versionId],
  );
  const files = indexedFiles.map(({ path, content }) => ({ path, content }));
  return {
    files,
    indexedFiles,
    get hash() {
      return files.length ? canonicalHash(files) : undefined;
    },
    get boundHashes(): Record<string, string> {
      const hash = this.hash;
      return hash ? { implementation: hash } : {};
    },
  };
}

async function writeFiles(
  tx: Queryable,
  versionId: string,
  origin: Origin,
  previous: readonly PackageImplementationFile[],
  files: readonly PackageImplementationFile[],
) {
  const original = new Map(
    previous.map(({ path, content }) => [path, content]),
  );
  const next = new Map(files.map(({ path, content }) => [path, content]));
  for (const path of original.keys())
    if (!next.has(path))
      await tx.query(
        "delete from package_implementation_files where workflow_version_id=$1 and path=$2",
        [versionId, path],
      );
  for (const [path, content] of next) {
    if (original.get(path) === content) continue;
    await tx.query(
      `insert into package_implementation_files
         (workflow_version_id,path,content,hash,map_revision,job_id)
       values($1,$2,$3,$4,$5,$6) on conflict(workflow_version_id,path) do update
       set content=excluded.content,hash=excluded.hash,
           map_revision=excluded.map_revision,job_id=excluded.job_id`,
      [
        versionId,
        path,
        content,
        createHash("sha256").update(content).digest("hex"),
        "revision" in origin ? origin.revision : null,
        "jobId" in origin ? origin.jobId : null,
      ],
    );
  }
  return readImplementation(tx, versionId);
}

export async function saveMappedFiles(
  tx: Queryable,
  versionId: string,
  revision: number,
  previous: readonly PackageImplementationFile[],
  files: readonly PackageImplementationFile[],
) {
  if (canonicalHash(previous) === canonicalHash(files))
    throw new RequestError(400, "The implementation edit has no changes.");
  return writeFiles(tx, versionId, { revision }, previous, files);
}

export async function applyAssignedChanges(
  tx: Queryable,
  job: Pick<DraftingJobRow, "id" | "workflow_version_id">,
  changes: readonly PackageFileChange[],
) {
  const versionId = job.workflow_version_id;
  const { files, indexedFiles } = await readImplementation(tx, versionId);
  const next = new Map(files.map((file) => [file.path, file]));
  for (const { path, content, previousHash } of changes) {
    const existing = indexedFiles.find(
      (file) => file.path.toLowerCase() === path.toLowerCase(),
    );
    if (
      (existing?.hash ?? null) !== previousHash ||
      (existing && existing.path !== path)
    )
      throw new RequestError(
        409,
        "The package file changed. Dispatch a fresh implementation job.",
      );
    if (content === null) next.delete(path);
    else next.set(path, { path, content });
  }
  const updated = [...next.values()];
  try {
    validatePackageImplementationFiles(updated);
  } catch (error) {
    throw new RequestError(409, String(error));
  }
  return writeFiles(tx, versionId, { jobId: job.id }, files, updated);
}
