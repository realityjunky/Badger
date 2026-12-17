import type { OutputSchema, WorkflowProtocol } from "../types.js";

export interface EvidenceDeclaration {
  id: string;
  schemaId: string;
  evidenceId: string;
}

export function evidenceDeclarations(
  protocol: WorkflowProtocol,
): EvidenceDeclaration[] {
  return protocol.outputSchemas.flatMap((schema: OutputSchema) =>
    schema.evidence.map((evidence) => ({
      id: `${schema.id}.${evidence.id}`,
      schemaId: schema.id,
      evidenceId: evidence.id,
    })),
  );
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return Boolean(value) && typeof value === "object" && !Array.isArray(value);
}

export function evidenceValue(
  evidence: Record<string, unknown> | undefined,
  declaration: EvidenceDeclaration,
): { found: boolean; value?: unknown } {
  if (!evidence) return { found: false };
  const logicalId = declaration.id;
  for (const key of [logicalId, declaration.evidenceId]) {
    if (Object.prototype.hasOwnProperty.call(evidence, key)) {
      return { found: true, value: evidence[key] };
    }
  }
  const scoped = evidence.schemaEvidence;
  if (!isRecord(scoped)) return { found: false };
  if (Object.prototype.hasOwnProperty.call(scoped, logicalId)) {
    return { found: true, value: scoped[logicalId] };
  }
  const schemaEvidence = scoped[declaration.schemaId];
  if (isRecord(schemaEvidence)) {
    if (
      Object.prototype.hasOwnProperty.call(
        schemaEvidence,
        declaration.evidenceId,
      )
    ) {
      return {
        found: true,
        value: schemaEvidence[declaration.evidenceId],
      };
    }
  }
  return { found: false };
}
