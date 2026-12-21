// canonicalize repeats stableValue's walk with a code-unit comparator instead
// of sharing it: stableValue is bundled into the WorkflowRuntime asset that
// every generated scaffold copies, so touching it would change scaffold
// hashes that in-progress authoring sessions recorded.
function canonicalize(value: unknown): unknown {
  if (Array.isArray(value)) return value.map(canonicalize);
  if (value && typeof value === "object") {
    return Object.fromEntries(
      Object.entries(value as Record<string, unknown>)
        .sort(([left], [right]) => (left < right ? -1 : left > right ? 1 : 0))
        .map(([key, item]) => [key, canonicalize(item)]),
    );
  }
  return value;
}

/**
 * The canonical JSON behind plan and proposal identities. Keys sort by
 * UTF-16 code unit, so the result does not depend on locale or ICU;
 * JavaScript still writes integer-like keys first, in numeric order, which is
 * just as deterministic. stableValue keeps its locale-aware order because
 * dossier, protocol, and WorkflowRuntime identities already depend on it, and
 * the runtime's private `canonicalHash` helpers in `checkpoints.ts` and
 * `snapshots.ts` are stableValue-based: never swap one form for the other.
 */
export function canonicalJson(value: unknown): string {
  return JSON.stringify(canonicalize(value));
}
