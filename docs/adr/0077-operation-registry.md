# Describe existing operations once

Phase 4, Milestone B. Extends ADRs 0005, 0034, 0035, 0036, 0062 and 0071.

The kernel exports a typed operation registry alongside the existing WorkflowRuntime Contract. The registry records stable names, schema revision, authority, bounded input and output, capability, confirmation, replay, redaction, finding projection, adapters and compatibility. Existing operation names and adapter behavior remain the source of truth. Registry entries describe those seams and validate MCP arguments. They do not create another runtime, authoring, evidence or approval authority.

Agent MCP tools are derived from registry descriptors. Profile membership, JSON Schema and strict parsing are shared, while handlers retain their existing service requests and local Runtime calls. Human-only names are documented in the inventory but absent from Agent tools. `open_dashboard` is a navigation handoff and never signs off.

Generated script bytes remain stable. Script commands retain existing aliases and explicit confirmation flags. HTTP route matching, authorization, HEAD and 405 handling remain in the HTTP adapter. Host installation still uses a connection-bound preview and digest recheck. Future adapter migration can add descriptors without changing these established artifacts.

The operation ID is scoped by adapter (`mcp.`, `runtime.`, `script.`, `http.`, `host.`, or `human.`) so historical names remain available while the registry detects duplicate or missing coverage. An identical authorized retry keeps existing adapter request or receipt replay behavior. The registry itself is read-only and does not persist operation state.
