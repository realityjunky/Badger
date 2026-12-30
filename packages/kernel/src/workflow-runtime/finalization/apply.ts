import type { WorkflowDurabilityProfile } from "../../types.js";

import type { WorkflowFinalizationBoundaryPhase } from "./schema.js";
import {
  WorkflowFinalizationConflictError,
  appendTransactionEvent,
  contentMaxBytes,
  currentOperation,
  hasTransactionEvent,
  materialIdentity,
  moveBaseFile,
  operationCanResume,
  operationConflictPaths,
  operationMatches,
  operationPostSourceExpected,
  operationPostTargetExpected,
  operationProgress,
  operationTargetExpected,
  readMaterial,
  removeBaseFile,
  sameIdentity,
  storageMatchesContent,
  uniqueStrings,
  writeBaseText,
} from "./shared.js";
import type {
  OperationMaterial,
  WorkflowFinalizationEventType,
} from "./shared.js";
import type {
  WorkflowFinalizationTransaction,
  WorkflowFinalizationTransactionOperation,
} from "./transaction.js";

async function ensureContentFile(
  root: string,
  relative: string,
  content: string,
  profile: WorkflowDurabilityProfile,
): Promise<void> {
  const expected = materialIdentity(content);
  const current = await readMaterial(root, relative, contentMaxBytes(profile));
  if (sameIdentity(current.identity, expected)) return;
  if (current.identity.exists) {
    throw new WorkflowFinalizationConflictError([relative]);
  }
  await writeBaseText(root, relative, content, contentMaxBytes(profile));
  const verified = await readMaterial(root, relative, contentMaxBytes(profile));
  if (!sameIdentity(verified.identity, expected)) {
    throw new WorkflowFinalizationConflictError([relative]);
  }
}

async function readValidatedOperation(
  baseRoot: string,
  operation: WorkflowFinalizationTransactionOperation,
  profile: WorkflowDurabilityProfile,
): Promise<OperationMaterial> {
  const actual = await currentOperation(baseRoot, operation, profile);
  if (!operationCanResume(operation, actual)) {
    throw new WorkflowFinalizationConflictError(
      operationConflictPaths(operation, actual),
    );
  }
  return actual;
}

async function appendOperationEvent(
  runRoot: string,
  profile: WorkflowDurabilityProfile,
  transaction: WorkflowFinalizationTransaction,
  operation: WorkflowFinalizationTransactionOperation,
  type: WorkflowFinalizationEventType,
  phase: WorkflowFinalizationBoundaryPhase,
  path: string,
): Promise<void> {
  await appendTransactionEvent(
    runRoot,
    profile,
    transaction,
    type,
    { phase, operationId: operation.id, path },
    operation.id,
  );
}

export async function applyTransactionOperation(
  runRoot: string,
  baseRoot: string,
  profile: WorkflowDurabilityProfile,
  transaction: WorkflowFinalizationTransaction,
  operation: WorkflowFinalizationTransactionOperation,
  recovery: boolean,
): Promise<void> {
  let actual = await readValidatedOperation(baseRoot, operation, profile);
  let progress = operationProgress(operation, actual);
  if (progress === null) {
    throw new WorkflowFinalizationConflictError(
      operationConflictPaths(operation, actual),
    );
  }
  if (progress === "post") {
    operation.status = "verified";
  } else if (
    operation.status === "pending" ||
    operation.status === "applying"
  ) {
    if (
      !hasTransactionEvent(
        transaction,
        "operation-staged",
        operation.id,
        "before-staging",
      )
    ) {
      await appendOperationEvent(
        runRoot,
        profile,
        transaction,
        operation,
        "operation-staged",
        "before-staging",
        operation.target,
      );
    }
    if (operation.previousTargetContent !== null && operation.backupPath) {
      await ensureContentFile(
        baseRoot,
        operation.backupPath,
        operation.previousTargetContent,
        profile,
      );
    }
    if (operation.content !== null && operation.stagedPath) {
      await ensureContentFile(
        baseRoot,
        operation.stagedPath,
        operation.content,
        profile,
      );
    }
    operation.status = "staged";
    if (
      !hasTransactionEvent(
        transaction,
        "operation-staged",
        operation.id,
        "staged",
      )
    ) {
      await appendOperationEvent(
        runRoot,
        profile,
        transaction,
        operation,
        "operation-staged",
        "staged",
        operation.target,
      );
    }
    actual = await readValidatedOperation(baseRoot, operation, profile);
    progress = operationProgress(operation, actual);
  }
  if (
    !hasTransactionEvent(
      transaction,
      "operation-started",
      operation.id,
      "before-operation",
    )
  ) {
    await appendOperationEvent(
      runRoot,
      profile,
      transaction,
      operation,
      "operation-started",
      "before-operation",
      operation.target,
    );
  }
  actual = await readValidatedOperation(baseRoot, operation, profile);
  progress = operationProgress(operation, actual);
  if (progress === null) {
    throw new WorkflowFinalizationConflictError(
      operationConflictPaths(operation, actual),
    );
  }
  if (operation.kind === "write" && progress !== "post") {
    if (operation.content === null || !operation.stagedPath) {
      throw new Error("Workflow finalization write staging is missing");
    }
    if (
      !sameIdentity(
        actual.target.identity,
        operationPostTargetExpected(operation),
      )
    ) {
      if (
        !hasTransactionEvent(
          transaction,
          "operation-quarantined",
          operation.id,
          "before-target-removal",
        )
      ) {
        await appendOperationEvent(
          runRoot,
          profile,
          transaction,
          operation,
          "operation-quarantined",
          "before-target-removal",
          operation.target,
        );
      }
      await removeBaseFile(baseRoot, operation.target, async () => {
        const current = await currentOperation(baseRoot, operation, profile);
        if (
          !operationMatches(current, operation.precondition) ||
          !current.staged?.identity.exists ||
          (operation.backupPath &&
            operation.precondition.target.exists &&
            !current.backup?.identity.exists)
        ) {
          throw new WorkflowFinalizationConflictError(
            operationConflictPaths(operation, current),
          );
        }
      });
      if (
        !hasTransactionEvent(
          transaction,
          "operation-quarantined",
          operation.id,
          "target-removed",
        )
      ) {
        await appendOperationEvent(
          runRoot,
          profile,
          transaction,
          operation,
          "operation-quarantined",
          "target-removed",
          operation.target,
        );
      }
      actual = await readValidatedOperation(baseRoot, operation, profile);
    }
    actual = await readValidatedOperation(baseRoot, operation, profile);
    if (!actual.target.identity.exists && actual.staged?.identity.exists) {
      if (
        !hasTransactionEvent(
          transaction,
          "operation-published",
          operation.id,
          "before-target-publication",
        )
      ) {
        await appendOperationEvent(
          runRoot,
          profile,
          transaction,
          operation,
          "operation-published",
          "before-target-publication",
          operation.target,
        );
      }
      const moved = await moveBaseFile(
        baseRoot,
        operation.stagedPath,
        operation.target,
        async () => {
          const current = await currentOperation(baseRoot, operation, profile);
          if (
            current.target.identity.exists ||
            !current.staged?.identity.exists ||
            (operation.backupPath &&
              operation.precondition.target.exists &&
              !current.backup?.identity.exists)
          ) {
            throw new WorkflowFinalizationConflictError(
              operationConflictPaths(operation, current),
            );
          }
        },
        async () => {
          const current = await currentOperation(baseRoot, operation, profile);
          if (
            !sameIdentity(
              current.target.identity,
              operationPostTargetExpected(operation),
            ) ||
            !storageMatchesContent(current, "staged", operation.content!) ||
            (operation.backupPath &&
              operation.precondition.target.exists &&
              !storageMatchesContent(
                current,
                "backup",
                operation.previousTargetContent!,
              ))
          ) {
            throw new WorkflowFinalizationConflictError(
              operationConflictPaths(operation, current),
            );
          }
        },
      );
      if (!moved) {
        throw new WorkflowFinalizationConflictError([
          operation.stagedPath,
          operation.target,
        ]);
      }
      operation.status = "target-published";
      await appendOperationEvent(
        runRoot,
        profile,
        transaction,
        operation,
        "operation-published",
        "target-published",
        operation.target,
      );
    }
  } else if (operation.kind === "remove" && progress !== "post") {
    if (operation.precondition.target.exists) {
      if (!operation.quarantinePath) {
        throw new Error("Workflow finalization remove quarantine is missing");
      }
      actual = await currentOperation(baseRoot, operation, profile);
      if (!actual.quarantine?.identity.exists) {
        if (
          !hasTransactionEvent(
            transaction,
            "operation-quarantined",
            operation.id,
            "before-quarantine",
          )
        ) {
          await appendOperationEvent(
            runRoot,
            profile,
            transaction,
            operation,
            "operation-quarantined",
            "before-quarantine",
            operation.target,
          );
        }
        const moved = await moveBaseFile(
          baseRoot,
          operation.target,
          operation.quarantinePath,
          async () => {
            const current = await currentOperation(
              baseRoot,
              operation,
              profile,
            );
            if (
              !operationMatches(current, operation.precondition) ||
              current.quarantine?.identity.exists
            ) {
              throw new WorkflowFinalizationConflictError(
                operationConflictPaths(operation, current),
              );
            }
          },
          async () => {
            const current = await currentOperation(
              baseRoot,
              operation,
              profile,
            );
            if (
              !operationMatches(current, operation.precondition) ||
              !storageMatchesContent(
                current,
                "quarantine",
                operation.previousTargetContent!,
              )
            ) {
              throw new WorkflowFinalizationConflictError(
                operationConflictPaths(operation, current),
              );
            }
          },
        );
        if (!moved) {
          throw new WorkflowFinalizationConflictError([
            operation.target,
            operation.quarantinePath,
          ]);
        }
      } else {
        await removeBaseFile(baseRoot, operation.target, async () => {
          const current = await currentOperation(baseRoot, operation, profile);
          if (
            !operationMatches(current, operation.precondition) ||
            !current.quarantine?.identity.exists
          ) {
            throw new WorkflowFinalizationConflictError(
              operationConflictPaths(operation, current),
            );
          }
        });
      }
      operation.status = "target-quarantined";
      if (
        !hasTransactionEvent(
          transaction,
          "operation-quarantined",
          operation.id,
          "quarantined",
        )
      ) {
        await appendOperationEvent(
          runRoot,
          profile,
          transaction,
          operation,
          "operation-quarantined",
          "quarantined",
          operation.target,
        );
      }
    }
  } else if (operation.kind === "move" && progress !== "post") {
    if (
      operation.content === null ||
      !operation.source ||
      !operation.quarantinePath
    ) {
      throw new Error("Workflow finalization move quarantine is missing");
    }
    actual = await currentOperation(baseRoot, operation, profile);
    progress = operationProgress(operation, actual);
    if (progress === "previous") {
      if (actual.quarantine?.identity.exists) {
        await removeBaseFile(baseRoot, operation.quarantinePath, async () => {
          const current = await currentOperation(baseRoot, operation, profile);
          if (
            !current.quarantine?.identity.exists ||
            !sameIdentity(
              current.quarantine.identity,
              materialIdentity(operation.previousSourceContent!),
            )
          ) {
            throw new WorkflowFinalizationConflictError(
              operationConflictPaths(operation, current),
            );
          }
        });
      }
      if (
        !hasTransactionEvent(
          transaction,
          "operation-quarantined",
          operation.id,
          "before-source-removal",
        )
      ) {
        await appendOperationEvent(
          runRoot,
          profile,
          transaction,
          operation,
          "operation-quarantined",
          "before-source-removal",
          operation.source,
        );
      }
      const moved = await moveBaseFile(
        baseRoot,
        operation.source,
        operation.quarantinePath,
        async () => {
          const current = await currentOperation(baseRoot, operation, profile);
          if (
            !operationMatches(current, operation.precondition) ||
            current.quarantine?.identity.exists
          ) {
            throw new WorkflowFinalizationConflictError(
              operationConflictPaths(operation, current),
            );
          }
        },
        async () => {
          const current = await currentOperation(baseRoot, operation, profile);
          if (
            !operationMatches(current, operation.precondition) ||
            !storageMatchesContent(
              current,
              "quarantine",
              operation.previousSourceContent!,
            )
          ) {
            throw new WorkflowFinalizationConflictError(
              operationConflictPaths(operation, current),
            );
          }
        },
      );
      if (!moved) {
        throw new WorkflowFinalizationConflictError([
          operation.source,
          operation.quarantinePath,
        ]);
      }
      operation.status = "source-quarantined";
      await appendOperationEvent(
        runRoot,
        profile,
        transaction,
        operation,
        "operation-quarantined",
        "source-removed",
        operation.source,
      );
    }
    actual = await currentOperation(baseRoot, operation, profile);
    progress = operationProgress(operation, actual);
    if (progress === "source-quarantined") {
      if (actual.target.identity.exists) {
        if (
          !hasTransactionEvent(
            transaction,
            "operation-quarantined",
            operation.id,
            "before-target-removal",
          )
        ) {
          await appendOperationEvent(
            runRoot,
            profile,
            transaction,
            operation,
            "operation-quarantined",
            "before-target-removal",
            operation.target,
          );
        }
        await removeBaseFile(baseRoot, operation.target, async () => {
          const current = await currentOperation(baseRoot, operation, profile);
          if (
            !current.source ||
            !sameIdentity(
              current.source.identity,
              operationPostSourceExpected(operation),
            ) ||
            !sameIdentity(
              current.target.identity,
              operationTargetExpected(operation),
            ) ||
            !current.quarantine?.identity.exists ||
            !operation.precondition.target.exists ||
            !current.backup?.identity.exists
          ) {
            throw new WorkflowFinalizationConflictError(
              operationConflictPaths(operation, current),
            );
          }
        });
        await appendOperationEvent(
          runRoot,
          profile,
          transaction,
          operation,
          "operation-quarantined",
          "target-removed",
          operation.target,
        );
        actual = await currentOperation(baseRoot, operation, profile);
      }
      if (
        !hasTransactionEvent(
          transaction,
          "operation-published",
          operation.id,
          "before-target-publication",
        )
      ) {
        await appendOperationEvent(
          runRoot,
          profile,
          transaction,
          operation,
          "operation-published",
          "before-target-publication",
          operation.target,
        );
      }
      const moved = await moveBaseFile(
        baseRoot,
        operation.quarantinePath,
        operation.target,
        async () => {
          const current = await currentOperation(baseRoot, operation, profile);
          if (
            !current.source ||
            !sameIdentity(
              current.source.identity,
              operationPostSourceExpected(operation),
            ) ||
            current.target.identity.exists ||
            !current.quarantine?.identity.exists ||
            (operation.precondition.target.exists &&
              !current.backup?.identity.exists)
          ) {
            throw new WorkflowFinalizationConflictError(
              operationConflictPaths(operation, current),
            );
          }
        },
        async () => {
          const current = await currentOperation(baseRoot, operation, profile);
          if (
            !current.source ||
            !sameIdentity(
              current.source.identity,
              operationPostSourceExpected(operation),
            ) ||
            !sameIdentity(
              current.target.identity,
              operationPostTargetExpected(operation),
            ) ||
            !storageMatchesContent(
              current,
              "quarantine",
              operation.previousSourceContent!,
            ) ||
            (operation.precondition.target.exists &&
              !storageMatchesContent(
                current,
                "backup",
                operation.previousTargetContent!,
              ))
          ) {
            throw new WorkflowFinalizationConflictError(
              operationConflictPaths(operation, current),
            );
          }
        },
      );
      if (!moved) {
        throw new WorkflowFinalizationConflictError([
          operation.quarantinePath,
          operation.target,
        ]);
      }
      operation.status = "target-published";
      await appendOperationEvent(
        runRoot,
        profile,
        transaction,
        operation,
        "operation-published",
        "target-published",
        operation.target,
      );
    }
  }
  actual = await currentOperation(baseRoot, operation, profile);
  progress = operationProgress(operation, actual);
  if (progress !== "post" && operation.kind === "move") {
    if (
      progress === "source-quarantined" &&
      actual.quarantine?.identity.exists &&
      actual.target.identity.exists
    ) {
      throw new WorkflowFinalizationConflictError(
        operationConflictPaths(operation, actual),
      );
    }
  }
  if (
    !hasTransactionEvent(
      transaction,
      "operation-started",
      operation.id,
      "after-operation",
    ) &&
    progress === "post"
  ) {
    await appendOperationEvent(
      runRoot,
      profile,
      transaction,
      operation,
      "operation-started",
      "after-operation",
      operation.target,
    );
  }
  const verified = await currentOperation(baseRoot, operation, profile);
  if (!operationMatches(verified, operation.expectedPostState)) {
    throw new WorkflowFinalizationConflictError(
      operationConflictPaths(operation, verified),
    );
  }
  operation.status = "verified";
  if (
    !hasTransactionEvent(
      transaction,
      "operation-verified",
      operation.id,
      "operation-verified",
    )
  ) {
    await appendOperationEvent(
      runRoot,
      profile,
      transaction,
      operation,
      "operation-verified",
      "operation-verified",
      operation.target,
    );
  }
  operation.status = "committed";
  if (
    !hasTransactionEvent(
      transaction,
      "operation-completed",
      operation.id,
      "operation-verified",
    )
  ) {
    await appendOperationEvent(
      runRoot,
      profile,
      transaction,
      operation,
      "operation-completed",
      "operation-verified",
      operation.target,
    );
  }
  if (recovery)
    transaction.recovery.crashBoundaries = uniqueStrings([
      ...transaction.recovery.crashBoundaries,
      ...transaction.events.map((event) => event.boundary),
    ]);
}
