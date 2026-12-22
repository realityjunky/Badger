# Operation registry and adapter coverage

The dashboard generator checks all registered method and path pairs. Each operation has a response schema. Shared records for the service live in `packages/kernel/src/service-responses.ts`. The generator rejects missing or unused schemas and duplicate operations. JSON callers validate successful results before displaying them. File downloads and event streams retain their transport handling.

The authenticated dispatcher checks the combined service and workflow route table before invoking API handlers. Unknown operations fail closed. The dashboard consumes the same operation input and output validators for shared JSON calls. See [browser contracts](dashboard-contracts.md) for intentionally separate transports. Consult [the Phase 5 acceptance record](archive/phase5-acceptance-matrix.md) for response coverage and remaining adapter differences.

The [generated table](operation-inventory.md) lists the operations and their owners. Rebuild the kernel before running `node docs/examples/operation-inventory.mjs --check`. The executable contracts live in [operations.ts](../packages/kernel/src/operations.ts). [ADR 0077](adr/0077-operation-registry.md) explains the compatibility decision.

## What each adapter enforces

| Surface | Contract and enforcement | Conformance checks |
| --- | --- | --- |
| WorkflowRuntime | The typed method map must cover every public method. Input shapes describe normalized arguments. The runtime checks the actual target, execution, bindings, revision and action. | Kernel operations, report baseline, durability and branch Attempt suites |
| Generated scripts | The factory derives command usage from the registry. `scriptInputSchema` describes the normalized operation after script argument parsing. The shipped scripts keep their original parsing, defaults, aliases, confirmation and runtime calls. | Asset digests, command enumeration, generated state and guard tests, real MCP and script report comparison |
| MCP | All 40 definitions, strict arguments, read-only hints and profile membership derive from the registry. Capability checks precede dispatch. A local profile conveys no authority. Result resources retain their 16 MiB limit and reauthorize every read. | MCP operations tests with all four profile selections, Operator, Engineer, Expert, host and machine verification tests |
| Service and dashboard | Run, drafting, working dossier, package, evaluation and review dispatch use shared method descriptions. MCP and dashboard consumers resolve common route templates. The server authenticates, filters fields, checks roles and delegates each mutation. | Server HTTP tests for each family, dashboard Run contract tests, gate replay and mismatch injection |
| Local hosts and Creator | Target choices, installation usage and preview digest shape are shared. The installer still verifies the exact saved preview, destination and package under lock. Creator retains its own CLI parser and named confirmations. | Host CLI, configuration and install tests, Creator binding and workspace layout tests |

## Reading a descriptor

Each operation has a revision, owner, schema pair, byte ceilings, permission, capability, confirmation and replay rule. Generic JSON envelopes describe extensible service results. Their domain records and bounds are detailed in the [public DTOs](public-dtos.md) and route handlers. The registry does not replace smaller transport or domain limits. HTTP error status and request IDs remain in the response adapter. Workflow findings retain their catalog code, severity, operation and arguments. Host errors stay local. Authorized results can contain user material and must never be logged as lineage.

A request ID replays one authorized result for its original actor and inputs. A different binding conflicts. For revision and action operations, inspect the current continuation after a lost response. A stale submission cannot advance twice. Drafting uses the existing revision, lease and session checks. A committed host preview is consumed. Operations without a replay key require inspection before retry. There is no shared response cache across these domains.

A person answers gates through the dashboard. The Operator tools `status` and `next` may deliver that answer, so neither is marked read-only. Machine submissions cannot provide human decisions. Legacy peers may omit their Runtime Contract offer. When present, an incompatible offer stops the operation before Run mutation. No transport was added.

The generated table covers protocol operations. Browser assets, login redirects, demo pages, auxiliary host diagnostics, prompts, resources and worker internals retain their adapter-specific contracts. Changes to those surfaces require review alongside the [baseline](contract-baseline.md).
