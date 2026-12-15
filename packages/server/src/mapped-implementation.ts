import {
  canonicalHash,
  prepareCheckerFiles,
  checkPackageImplementation,
  type WorkingDossierEdit,
  type WorkflowMapContract,
} from "@realityjunky/badger";
import { recordAudit, type WriteContext } from "./audit.js";
import type { Queryable } from "./database/database.js";
import type { ServiceDependencies } from "./dependencies.js";
import { RequestError } from "./http/errors.js";
import { buildImplementationFiles } from "./packages.js";
import { readPublishedPackage } from "./publications.js";
import type { WorkflowVersion } from "./workflows.js";

/** Runs in the map edit's locked transaction. Once a scaffold exists,
 * changes must go through the existing implementation assignment. */
export async function saveInitialImplementation(
  tx: Queryable,
  deps: ServiceDependencies,
  context: WriteContext,
  version: WorkflowVersion,
  revision: number,
  contract: WorkflowMapContract,
  {
    fromPublication,
    changes,
  }: NonNullable<WorkingDossierEdit["implementation"]>,
) {
  if (
    (
      await tx.query(
        "select 1 from workflow_packages where workflow_version_id=$1 limit 1",
        [version.id],
      )
    ).rows.length
  )
    throw new RequestError(
      409,
      "A package already exists. Use an assigned implementation job to change its files.",
    );

  const previous = await buildImplementationFiles(tx, version.id);
  let base = previous;
  if (fromPublication) {
    if (previous.length || !version.inheritedFromVersionId)
      throw new RequestError(
        409,
        "A published base requires a successor with an empty working implementation.",
      );
    const { publication, snapshot } = await readPublishedPackage(
      tx,
      version.workflowId,
      fromPublication.id,
      fromPublication.packageHash,
    );
    if (publication.workflowVersionId !== version.inheritedFromVersionId)
      throw new RequestError(
        409,
        "Choose a publication of the immediate predecessor.",
      );
    base = snapshot.files
      .filter((file) => file.path.startsWith("implementation/"))
      .map(({ path, content }) => {
        const text = Buffer.from(content, "base64").toString("utf8");
        if (
          text.includes("\0") ||
          Buffer.from(text).toString("base64") !== content
        )
          throw new RequestError(
            409,
            "The published implementation must be UTF-8 text.",
          );
        return { path, content: text };
      });
  }

  const nodes = Object.values(contract.nodes);
  let files;
  let inventory;
  try {
    files = prepareCheckerFiles(nodes, base, changes);
    inventory = checkPackageImplementation(nodes, files).inventory;
  } catch (error) {
    throw new RequestError(
      400,
      error instanceof Error ? error.message : String(error),
    );
  }
  if (canonicalHash(previous) === canonicalHash(files))
    throw new RequestError(400, "The implementation edit has no changes.");

  const original = new Map(previous.map((file) => [file.path, file.content]));
  const next = new Map(files.map((file) => [file.path, file.content]));
  for (const path of original.keys())
    if (!next.has(path))
      await tx.query(
        "delete from package_implementation_files where workflow_version_id=$1 and path=$2",
        [version.id, path],
      );
  for (const { path, sha256 } of inventory) {
    if (original.get(path) === next.get(path)) continue;
    await tx.query(
      `insert into package_implementation_files (workflow_version_id,path,content,hash,map_revision)
       values($1,$2,$3,$4,$5) on conflict(workflow_version_id,path) do update
       set content=excluded.content,hash=excluded.hash,map_revision=excluded.map_revision,job_id=null`,
      [version.id, path, next.get(path), sha256, revision],
    );
  }
  const saved = await buildImplementationFiles(tx, version.id);
  await recordAudit(tx, deps, {
    actor: context,
    channel: context.channel,
    action: "working_implementation.saved",
    target: { type: "workflow_version", id: version.id },
    before: previous.length
      ? { revision: revision - 1, hash: canonicalHash(previous) }
      : null,
    after: { revision, hash: canonicalHash(saved) },
    reason: fromPublication
      ? "Prepared implementation from publication " +
        fromPublication.id +
        " at " +
        fromPublication.packageHash
      : "Prepared local checker files for the first candidate",
    requestId: context.requestId,
  });
}
