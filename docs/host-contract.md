# Host contract

An installed Badger workflow package is a directory of plain files: `SKILL.md`, the
Agent Skill directories, `badger/` metadata, `reference/` protocol and inventory
files, and bundled `scripts/`. The package carries its own runtime, so a host only
provides what the files need to execute. The installer writes the package and its
ownership record through host descriptors; see
[`packages/hosts/README.md`](../packages/hosts/README.md).

## Minimum

- **Node.js 22 or later** as `node` on `PATH`. The installed script adapter
  (`scripts/workflow-state.mjs`) and its bundled `scripts/workflow-runtime.mjs`
  are the runtime; nothing else needs to be installed.
- **A writable project directory** for `.badger/` Run state and artifacts. A
  standalone Run keeps its state under `<project>/.badger/runs/<runId>/`, including
  `run-state.json`, `trajectory.jsonl`, `artifacts.json`, and the output artifacts
  declared by the workflow.
- **No Badger checkout, MCP server, or network access.** A package installed from
  a `.badgerpkg` bundle runs from its installed files alone. The installer verifies
  the bundle hash, package hash, file list, and every file hash before writing a
  destination, and records the bundle hash as provenance.

## Optional

- **An MCP client and a Badger deployment for mirrored Runs and gates.** A bundle
  install is skills only unless the person supplies MCP options: `--url` with a
  token environment variable, or for the generic host `--mcp-json PATH` together
  with `--url`. Without them no MCP entry is written and no deployment is needed.
- **A non-interactive agent command for trial runs.** This is a separate spec and
  is not required to run a package through its script adapter.

## Running an installed package

From the project directory, after installing a bundle skills-only:

```sh
node <skills-dir>/badger-<workflow-id>/scripts/workflow-state.mjs init \
  --project <project> --run-id <run-id>
node <skills-dir>/badger-<workflow-id>/scripts/workflow-state.mjs next \
  --project <project> --run-id <run-id>
node <skills-dir>/badger-<workflow-id>/scripts/workflow-state.mjs record <node> \
  '{"summary":"..."}' --project <project> --run-id <run-id>
```

The conformance test in `packages/hosts/test/conformance.test.ts` builds a bundle,
installs it with only Node on `PATH` and no `BADGER_*` variables, drives a full Run
through the installed script adapter, and uninstalls it.
