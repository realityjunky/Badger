import {
  evaluationReportSchema,
  evaluationsViewSchema,
  type WorkflowMcpCertificationEvidence,
} from "@realityjunky/badger";
import type { z } from "zod";
export type EvaluationReport = z.infer<typeof evaluationReportSchema>;
export type EvaluationsView = z.infer<typeof evaluationsViewSchema>;

/** Checks a report groups with runtime certification rather than package checks. */
export const isRuntimeCheck = (id: string) =>
  id === "workflow-runtime-certification" || id === "mcp-runtime-certification";

const MCP_NEGATIVE_CASES = [
  "rootBindingRequired",
  "refusedStartRegisteredNothing",
  "skippedNodeRefused",
  "missingCompletionRefused",
  "illegalRouteRefused",
  "exhaustedCycleRefused",
] as const satisfies readonly (keyof WorkflowMcpCertificationEvidence)[];

/** Badger MCP evidence shaped like a runtime phase, its refusals as negative cases. */
export function mcpPhaseEvidence(
  mcp: WorkflowMcpCertificationEvidence,
): Record<string, unknown> {
  const negative: readonly string[] = MCP_NEGATIVE_CASES;
  return {
    ...Object.fromEntries(
      Object.entries(mcp).filter(([key]) => !negative.includes(key)),
    ),
    negativeCases: Object.fromEntries(
      MCP_NEGATIVE_CASES.map((key) => [key, mcp[key]]),
    ),
  };
}
