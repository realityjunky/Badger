import type { RuntimeIdentity } from "../../engine/types.js";
import type {
  WorkflowDurabilityProfile,
  WorkflowFinalizationDefinition,
  WorkflowFinalizationMaterialIdentity,
} from "../../types.js";

import { WorkflowFinalizationInjectedFaultError } from "./faults.js";
import { validateWorkflowFinalizationPlanDeclaration } from "./preview.js";
import { buildFinalizationReceipt, publishReceipt } from "./receipt.js";
import {
  WORKFLOW_FINALIZATION_TRANSACTION_PATH,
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
  operationSourceExpected,
  operationTargetExpected,
  readMaterial,
  removeBaseFile,
  sameIdentity,
  sameStableValue,
  storageMatchesContent,
  uniqueStrings,
  writeBaseText,
  writeTransaction,
} from "./shared.js";
import type { OperationMaterial } from "./shared.js";
import {
  applyTransaction,
  commitTransaction,
  completeFinalizationCleanup,
  readWorkflowFinalizationTransaction,
} from "./transaction.js";
import type {
  WorkflowFinalizationRecoveryResult,
  WorkflowFinalizationTransaction,
  WorkflowFinalizationTransactionOperation,
} from "./transaction.js";

function transactionAffectedPaths(
  transaction: WorkflowFinalizationTransaction,
): string[] {
  return uniqueStrings(
    transaction.operations.flatMap((operation) => [
      operation.target,
      ...(operation.source ? [operation.source] : []),
      ...(operation.stagedPath ? [operation.stagedPath] : []),
      ...(operation.backupPath ? [operation.backupPath] : []),
      ...(operation.quarantinePath ? [operation.quarantinePath] : []),
    ]),
  );
}

function recoveryBlocked(
  transaction: WorkflowFinalizationTransaction,
  error: unknown,
): WorkflowFinalizationRecoveryResult {
  if (
    error instanceof WorkflowFinalizationInjectedFaultError ||
    (error instanceof Error &&
      error.message === "deterministic workflow finalization fault")
  ) {
    throw error;
  }
  if (error instanceof WorkflowFinalizationConflictError) {
    return {
      status: "blocked",
      transaction,
      unknownPaths: [...error.paths],
    };
  }
  if (
    error instanceof Error &&
    ((error as NodeJS.ErrnoException).code === "ENOENT" ||
      (error as NodeJS.ErrnoException).code === "ENOTDIR" ||
      /crosses a symbolic link|must be a real (?:file|directory|any)|not a regular file|not valid UTF-8|resolves outside the project root/u.test(
        error.message,
      ))
  ) {
    return {
      status: "blocked",
      transaction,
      unknownPaths: transactionAffectedPaths(transaction),
    };
  }
  throw error;
}

export async function recoverWorkflowFinalization(options: {
  runRoot: string;
  baseRoot: string;
  profile: WorkflowDurabilityProfile;
  execution?: RuntimeIdentity;
  runId?: string;
  definition?: WorkflowFinalizationDefinition;
}): Promise<WorkflowFinalizationRecoveryResult> {
  const transaction = await readWorkflowFinalizationTransaction(
    options.runRoot,
    options.profile,
  );
  if (!transaction) return { status: "none" };
  if (options.definition) {
    validateWorkflowFinalizationPlanDeclaration(
      transaction.plan,
      options.definition,
    );
  }
  if (options.runId !== undefined && transaction.runId !== options.runId) {
    throw new WorkflowFinalizationConflictError(["runId"]);
  }
  if (
    options.execution !== undefined &&
    !sameStableValue(transaction.execution, options.execution)
  ) {
    throw new WorkflowFinalizationConflictError(["execution"]);
  }
  if (transaction.status === "committed") {
    if (!transaction.receipt)
      throw new Error("Workflow finalization committed receipt is missing");
    let current: OperationMaterial[];
    try {
      current = await Promise.all(
        transaction.operations.map((operation) =>
          currentOperation(options.baseRoot, operation, options.profile),
        ),
      );
    } catch (error) {
      return recoveryBlocked(transaction, error);
    }
    const unknown = current.flatMap((material, index) =>
      operationMatches(
        material,
        transaction.operations[index].expectedPostState,
      )
        ? []
        : [
            transaction.operations[index].target,
            ...(transaction.operations[index].source
              ? [transaction.operations[index].source!]
              : []),
          ],
    );
    if (unknown.length > 0) {
      return {
        status: "blocked",
        transaction,
        unknownPaths: uniqueStrings(unknown),
      };
    }
    try {
      if (
        transaction.cleanup.status !== "completed" ||
        transaction.receipt.cleanup.status !== "completed"
      ) {
        transaction.recovery = {
          status: "recovered",
          crashBoundaries: uniqueStrings(
            transaction.events.map((event) => event.boundary),
          ),
        };
        await writeTransaction(options.runRoot, options.profile, transaction);
      }
      const receipt = await completeFinalizationCleanup(
        options.runRoot,
        options.baseRoot,
        options.profile,
        transaction,
      );
      return { status: "recovered", transaction, receipt };
    } catch (error) {
      return recoveryBlocked(transaction, error);
    }
  }
  if (transaction.status === "rolling-back") {
    return rollbackWorkflowFinalization(options);
  }
  if (transaction.status === "rolled-back") {
    try {
      const receipt = await completeFinalizationCleanup(
        options.runRoot,
        options.baseRoot,
        options.profile,
        transaction,
      );
      return { status: "rolled-back", transaction, receipt };
    } catch (error) {
      return recoveryBlocked(transaction, error);
    }
  }
  transaction.recovery = {
    status: "recovered",
    crashBoundaries: uniqueStrings(
      transaction.events.map((event) => event.boundary),
    ),
  };
  try {
    await applyTransaction(
      options.runRoot,
      options.baseRoot,
      options.profile,
      transaction,
      true,
    );
    await commitTransaction(
      options.runRoot,
      options.baseRoot,
      options.profile,
      transaction,
    );
    const receipt = await completeFinalizationCleanup(
      options.runRoot,
      options.baseRoot,
      options.profile,
      transaction,
    );
    return { status: "recovered", transaction, receipt };
  } catch (error) {
    return recoveryBlocked(transaction, error);
  }
}

async function restoreContent(
  root: string,
  relative: string,
  content: string | null,
  expectedCurrent: WorkflowFinalizationMaterialIdentity,
  profile: WorkflowDurabilityProfile,
): Promise<void> {
  const verifyCurrent = async () => {
    const current = await readMaterial(
      root,
      relative,
      contentMaxBytes(profile),
    );
    if (!sameIdentity(current.identity, expectedCurrent)) {
      throw new WorkflowFinalizationConflictError([relative]);
    }
  };
  if (content === null) {
    await removeBaseFile(root, relative, verifyCurrent);
    return;
  }
  await writeBaseText(
    root,
    relative,
    content,
    contentMaxBytes(profile),
    verifyCurrent,
  );
}

async function rollbackTransactionOperation(
  baseRoot: string,
  operation: WorkflowFinalizationTransactionOperation,
  actual: OperationMaterial,
  profile: WorkflowDurabilityProfile,
): Promise<void> {
  if (operation.kind === "write") {
    if (operationMatches(actual, operation.precondition)) return;
    await restoreContent(
      baseRoot,
      operation.target,
      operation.previousTargetContent,
      actual.target.identity,
      profile,
    );
    return;
  }
  if (operation.kind === "remove") {
    if (!operation.precondition.target.exists) return;
    if (!operation.quarantinePath || actual.target.identity.exists) {
      if (!actual.target.identity.exists) {
        throw new WorkflowFinalizationConflictError([
          operation.target,
          ...(operation.quarantinePath ? [operation.quarantinePath] : []),
        ]);
      }
      return;
    }
    const moved = await moveBaseFile(
      baseRoot,
      operation.quarantinePath,
      operation.target,
      async () => {
        const current = await currentOperation(baseRoot, operation, profile);
        if (
          current.target.identity.exists ||
          !current.quarantine?.identity.exists ||
          !sameIdentity(
            current.quarantine.identity,
            materialIdentity(operation.previousTargetContent!),
          )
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
            operationTargetExpected(operation),
          ) ||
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
        operation.quarantinePath,
        operation.target,
      ]);
    }
    return;
  }
  if (!operation.source || !actual.source) {
    throw new WorkflowFinalizationConflictError([operation.target]);
  }
  const sourcePre = sameIdentity(
    actual.source.identity,
    operationSourceExpected(operation),
  );
  const sourcePost = sameIdentity(
    actual.source.identity,
    operationPostSourceExpected(operation),
  );
  const targetPre = sameIdentity(
    actual.target.identity,
    operationTargetExpected(operation),
  );
  const targetPost = sameIdentity(
    actual.target.identity,
    operationPostTargetExpected(operation),
  );
  if (sourcePre && targetPre) return;
  if (sourcePost && targetPre) {
    if (!operation.quarantinePath) {
      throw new WorkflowFinalizationConflictError([
        operation.source,
        operation.target,
      ]);
    }
    const moved = await moveBaseFile(
      baseRoot,
      operation.quarantinePath,
      operation.source,
      async () => {
        const current = await currentOperation(baseRoot, operation, profile);
        if (
          current.source?.identity.exists ||
          !sameIdentity(
            current.target.identity,
            operationTargetExpected(operation),
          ) ||
          !current.quarantine?.identity.exists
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
            operationSourceExpected(operation),
          ) ||
          !sameIdentity(
            current.target.identity,
            operationTargetExpected(operation),
          ) ||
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
        operation.quarantinePath,
        operation.source,
      ]);
    }
    return;
  }
  if (sourcePost && targetPost) {
    const moved = await moveBaseFile(
      baseRoot,
      operation.target,
      operation.source,
      async () => {
        const current = await currentOperation(baseRoot, operation, profile);
        if (
          current.source?.identity.exists ||
          !sameIdentity(
            current.target.identity,
            operationPostTargetExpected(operation),
          )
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
            operationSourceExpected(operation),
          ) ||
          !sameIdentity(
            current.target.identity,
            operationPostTargetExpected(operation),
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
        operation.source,
      ]);
    }
    if (operation.precondition.target.exists) {
      if (!operation.backupPath) {
        throw new WorkflowFinalizationConflictError([operation.target]);
      }
      const restored = await moveBaseFile(
        baseRoot,
        operation.backupPath,
        operation.target,
        async () => {
          const current = await currentOperation(baseRoot, operation, profile);
          if (
            current.target.identity.exists ||
            !current.backup?.identity.exists ||
            !current.source?.identity.exists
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
              operationSourceExpected(operation),
            ) ||
            !sameIdentity(
              current.target.identity,
              operationTargetExpected(operation),
            ) ||
            !storageMatchesContent(
              current,
              "backup",
              operation.previousTargetContent!,
            )
          ) {
            throw new WorkflowFinalizationConflictError(
              operationConflictPaths(operation, current),
            );
          }
        },
      );
      if (!restored) {
        throw new WorkflowFinalizationConflictError([
          operation.backupPath,
          operation.target,
        ]);
      }
    }
    return;
  }
  if (sourcePre && targetPost) {
    throw new WorkflowFinalizationConflictError([
      operation.source,
      operation.target,
    ]);
  }
  throw new WorkflowFinalizationConflictError([
    operation.source,
    operation.target,
  ]);
}

export async function rollbackWorkflowFinalization(options: {
  runRoot: string;
  baseRoot: string;
  profile: WorkflowDurabilityProfile;
  execution?: RuntimeIdentity;
  runId?: string;
  definition?: WorkflowFinalizationDefinition;
}): Promise<WorkflowFinalizationRecoveryResult> {
  const transaction = await readWorkflowFinalizationTransaction(
    options.runRoot,
    options.profile,
  );
  if (!transaction) return { status: "none" };
  if (options.definition) {
    validateWorkflowFinalizationPlanDeclaration(
      transaction.plan,
      options.definition,
    );
  }
  if (options.runId !== undefined && transaction.runId !== options.runId) {
    throw new WorkflowFinalizationConflictError(["runId"]);
  }
  if (
    options.execution !== undefined &&
    !sameStableValue(transaction.execution, options.execution)
  ) {
    throw new WorkflowFinalizationConflictError(["execution"]);
  }
  if (transaction.status === "rolled-back") {
    const receipt = await completeFinalizationCleanup(
      options.runRoot,
      options.baseRoot,
      options.profile,
      transaction,
    );
    return { status: "rolled-back", transaction, receipt };
  }
  if (transaction.status === "committed") {
    return {
      status: "blocked",
      transaction,
      unknownPaths: [WORKFLOW_FINALIZATION_TRANSACTION_PATH],
    };
  }
  transaction.status = "rolling-back";
  await appendTransactionEvent(
    options.runRoot,
    options.profile,
    transaction,
    "rolling-back",
    { phase: "rolling-back" },
    null,
  );
  for (const operation of [...transaction.operations].reverse()) {
    try {
      const actual = await currentOperation(
        options.baseRoot,
        operation,
        options.profile,
      );
      if (!operationCanResume(operation, actual)) {
        return {
          status: "blocked",
          transaction,
          unknownPaths: operationConflictPaths(operation, actual),
        };
      }
      if (
        operation.status === "rolled-back" &&
        operationMatches(actual, operation.precondition)
      ) {
        continue;
      }
      if (
        !hasTransactionEvent(
          transaction,
          "operation-rolled-back",
          operation.id,
          "before-rollback-operation",
        )
      ) {
        await appendTransactionEvent(
          options.runRoot,
          options.profile,
          transaction,
          "operation-rolled-back",
          {
            phase: "before-rollback-operation",
            operationId: operation.id,
            path: operation.target,
          },
          operation.id,
        );
      }
      await rollbackTransactionOperation(
        options.baseRoot,
        operation,
        actual,
        options.profile,
      );
      const verified = await currentOperation(
        options.baseRoot,
        operation,
        options.profile,
      );
      if (!operationMatches(verified, operation.precondition)) {
        throw new WorkflowFinalizationConflictError([
          operation.target,
          ...(operation.source ? [operation.source] : []),
        ]);
      }
      operation.status = "rolled-back";
      await appendTransactionEvent(
        options.runRoot,
        options.profile,
        transaction,
        "operation-rolled-back",
        {
          phase: "rollback-verified",
          operationId: operation.id,
          path: operation.target,
        },
        operation.id,
      );
      await appendTransactionEvent(
        options.runRoot,
        options.profile,
        transaction,
        "operation-rolled-back",
        {
          phase: "rolled-back",
          operationId: operation.id,
          path: operation.target,
        },
        operation.id,
      );
    } catch (error) {
      return recoveryBlocked(transaction, error);
    }
  }
  transaction.recovery = {
    status: "rolled-back",
    crashBoundaries: uniqueStrings(
      transaction.events.map((event) => event.boundary),
    ),
  };
  try {
    await appendTransactionEvent(
      options.runRoot,
      options.profile,
      transaction,
      "rolling-back",
      { phase: "before-receipt" },
      null,
    );
    const receipt = buildFinalizationReceipt(transaction, "rolled-back");
    await publishReceipt(options.runRoot, options.profile, receipt);
    transaction.receipt = receipt;
    transaction.status = "rolled-back";
    await appendTransactionEvent(
      options.runRoot,
      options.profile,
      transaction,
      "rolled-back",
      { phase: "rolled-back" },
      null,
    );
    const finalReceipt = await completeFinalizationCleanup(
      options.runRoot,
      options.baseRoot,
      options.profile,
      transaction,
    );
    return {
      status: "rolled-back",
      transaction,
      receipt: finalReceipt,
    };
  } catch (error) {
    return recoveryBlocked(transaction, error);
  }
}
