# `@realityjunky/badger-hosts`

Installation still requires confirmation of the saved preview. Keep the original runtime for historical packages and consult the [compatibility matrix](../../docs/workflow-runtime-certification.md) before a schema 2 installation. Host commit telemetry is optional.

The local filesystem adapter installs immutable published Badger packages and
Badger MCP configuration. It never approves, publishes, or changes Authoring or
WorkflowRuntime state. The dashboard supplies an installation prompt bound to
the exact publication, host, scope and platform.

## Install with an Agent

Choose **Copy installation prompt** under **Install locally** and paste it into
the Agent open in your target project. The Agent prepares Node 22+, npm and the
Badger checkout on the Run computer, then launches `badger-hosts agent-install`.
In the local browser form, enter an Operator-scoped personal access token for
the displayed Badger deployment. Form submission confirms the displayed package
and installation location. The installer verifies the published hash and applies
the ordinary host preview and digest checks. The result includes the installed
directory, its verified hash and the applied preview digest.

When Badger sets up the Operator MCP, it saves the token in the Run computer’s
system credential store. Linux uses the desktop Secret Service. Agent-assisted
installs that use this credential share it for the same Badger deployment and
local user. Reinstall with a new token to update an installer-managed credential.
The installer prints a loopback URL if you need to open its token form yourself.

If the selected host and scope already contain an unmanaged, enabled local
Badger MCP entry with a matching `BADGER_URL`, installation reuses that entry.
The token submitted in the form authorizes the package download. The existing
MCP command, profile, and credentials determine Run access.

## Manual CLI setup

Build from the repository root with `npm ci && npm run build`. Make both commands
available with `npm link -w packages/hosts -w packages/mcp`, or launch each built
`dist/src/cli.js` with Node 22+. Linking is a local setup action, separate from
package installation. The installer does not download or execute an MCP binary.

## Install a bundle without a server

A deterministic `.badgerpkg` bundle carries a published package and its manifest;
no deployment, token, or network is needed. Build one from a published package with
`badger bundle <name> --project <dir> --out <file.badgerpkg> --confirm`, then
preview and commit it locally:

```sh
badger-hosts preview-install --bundle workflow.badgerpkg --host codex --scope project
# Review the preview, then run the returned commit command with its digest.
```

`preview-install --bundle` verifies `bundleHash`, `packageHash`, the manifest file
list, and every file hash before it reads any destination; a mismatch or unknown
file refuses the preview and names the path. The preview, digest, lock,
atomic-write, conflict, and uninstall rules are the same as publication installs.
The install record stores `source: "bundle"` and the bundle hash as provenance.

Without MCP options the install is skills only. Supply `--url URL` (and
`--mcp-json PATH` for the generic host) to also write the Badger MCP entry; the
entry references the token environment variable like a manual publication install.
See the [host contract](../../docs/host-contract.md) for what an installed package
needs from its host.

## Local preview and confirmation

[The operation registry](../../docs/operation-registry.md) supplies the CLI target choices and confirmation shape. The installer compares the saved digest and rechecks the target under lock. Preview again after a change.

Set `BADGER_TOKEN` outside configuration files, in the shell used by the CLI and
the environment that starts the Agent host. Use an Operator-scoped token whose
person holds Operator, Engineer, or Administrator access to the workflow.
Never put the token in a command argument, a preview, a plan, or source control.

Run from the target project using the workflow ID, publication ID and package
hash of the published package. For example:

```sh
badger-hosts preview-install --url https://badger.example/team \
  --workflow WORKFLOW_ID --publication PUBLICATION_ID --package-hash SHA256 \
  --host codex --scope project
```

`--project /absolute/project` and `--home /absolute/home` override the current
directory and operating-system home. Project and user scopes always target their
respective root. `--command /absolute/path/to/badger-mcp` selects an executable
with no shell interpretation; repeat `--arg VALUE` for each executable argument.
For example, `--command /absolute/path/to/node --arg /absolute/Badger/packages/mcp/dist/src/cli.js`
launches the built MCP directly on laptops, including Windows, without a global
npm command shim. Paths with spaces must be one quoted argument. Arguments are
part of the reviewed digest and preserved in uninstall previews.
`--profile operator` is the default.

PowerShell uses the call operator `&` and doubles embedded single quotes. For a
manual Windows install, supply the built MCP's `cli.js` path so the Agent host
can launch `node` directly. For example:

```powershell
& 'badger-hosts' 'preview-install' '--url' 'https://badger.example/team' '--workflow' 'WORKFLOW_ID' '--publication' 'PUBLICATION_ID' '--package-hash' 'SHA256' '--host' 'codex' '--scope' 'project' '--command' 'node' '--arg' 'C:\Badger\packages\mcp\dist\src\cli.js'
& 'badger-hosts' 'preview-uninstall' '--workflow' 'WORKFLOW_ID' '--host' 'codex' '--scope' 'project'
```

CLI previews include `commitCommands.posix` and `commitCommands.powershell`;
`commitCommand` selects the local platform's form. Review the preview and run
the form for your shell with its exact digest.

Preview downloads through the publication API, refuses redirects, verifies the
selected publication identity and bytes using the kernel's snapshot verifier,
then reads local ownership and every destination. It prints all persistent file
writes/deletes and directory creations/removals, expected current hashes, new
content hashes and sizes, any new MCP entry, the package hash, and one digest.
A preview with `reusesExistingMcp: true` preserves the existing entry.
Existing unrelated configuration values never appear in the preview.

The private preview plan uses a `0700` temporary directory and a `0600` file. It
contains published bytes and paths, never the token or copies of pre-existing
configuration. Review the operations before running the printed commit command:

```sh
badger-hosts commit --plan /private/temporary/plan.json --digest PREVIEW_DIGEST --confirm
```

Commit requires both confirmation and the exact digest, takes the selected root's
exclusive lock, `.badger-install.lock`, which every host's commits share,
recalculates the complete preview, and refuses stale content, changed root
identity or unsafe paths before any persistent write. Individual file writes use
the kernel's contained atomic writer and recheck the expected hash. A replaced
file keeps its permission bits, so a private `0600` configuration stays private
after install and uninstall; new files get the default mode. It verifies
the installed directory against the published hash. Successful CLI commits remove
the private plan. Temporary locks and atomic staging files are transient adapter
bookkeeping. The lock file records the committing process ID and start time. A
process killed while committing may leave its lock or a partial installation;
later commits at that root refuse and name the lock file. If no installation is
running, inspect the preview and files before manually deleting the stale lock
or repairing files. The installer never automatically deletes unknown files to
recover from interruption.

```sh
badger-hosts preview-uninstall --workflow WORKFLOW_ID --host codex --scope project
# Review, then run the returned separate commit command with its digest.
```

Uninstall verifies the entire owned package first. It removes the MCP entry only
after the final managed workflow for this host/scope is removed, retaining every
unrelated setting and other server. A reused entry remains in place after the
last package is removed. Empty parent directories may remain. Modified packages,
extra files, unowned destinations, malformed configurations, and incompatible
same-name MCP entries are conflicts. Review them before previewing again. JSON
keeps its unrelated formatting. Codex's managed TOML block is appended and
removed while retaining unrelated text, and text added after the block keeps its
own line. A removal whose result does not parse, or still has a Badger entry, is
refused. Unsafe inline TOML layouts are refused.
Claude Code and WorkBuddy project scope share `.mcp.json`, and one host at a time
manages its Badger entry. While one has Badger workflows installed there, the
other refuses and names it rather than silently acquiring ownership; uninstall
them from that host first, or use user scope.

## Trial runs

`badger-hosts trial` executes an installed workflow in a host against a fixture
and writes a hash-bound report. It never modifies the user's project or the
installed package.

```sh
badger-hosts trial --installed <skills-dir-or-workflow-dir> \
  --fixture <fixture-dir> --out <report.json> [--host <id>] \
  [--agent-command <exe> [--arg <value> ...]] [--timeout-seconds <n>] \
  [--keep] [--json]
```

`--installed` is an installed workflow directory or the host skills directory
containing it. The command resolves the package and hash from the nearest
`.badger/hosts/<host>.json` install record, verifies the installed files, and
refuses a modified package. The fixture directory holds `fixture.json` (schema
1: `schema`, optional `description`, optional `timeoutSeconds`, and
`expectations` of `file-exists`, `text-contains`, or `file-sha256`) and an
`inputs/` directory.

Each trial creates a private temporary project outside the user's project,
copies `inputs/` into it, creates `outputs/`, and writes `prompt.md` naming the
installed entry Skill, package hash, inputs, and the rule to write only inside
the temporary project. The Agent runs with that directory as its working
directory and a sanitized environment. Without `--agent-command`, the host
descriptor's `trial` template supplies the command: `{prompt}` is replaced by
the prompt path, or, when `prompt` is `"stdin"`, the prompt is written to the
Agent's standard input. Commands run without a shell.

Standard output and standard error are captured separately, each capped at
2 MiB with truncation recorded in the report and transcript. The timeout comes
from `--timeout-seconds`, then the fixture's `timeoutSeconds`, defaulting to 600
seconds; a timed-out Agent is terminated and recorded as `timedOut`. After exit
the trial reads Run state under the temporary project's `.badger/`, lists
`outputs/` artifacts, evaluates each expectation, and writes the schema 1 report
and its transcript next to `--out`. The report's `reportHash` covers the
canonical JSON without that field and is checked by the kernel's
`validateTrialRunReport`. Environment values, tokens, and absolute host paths
outside the temporary project do not appear in the report or transcript.

The command exits 0 only when the Agent exited 0 and every expectation passed,
and 1 otherwise; the report is written in both cases. `--keep` preserves the
temporary project and prints its path. `--json` prints the report path,
transcript path, pass flag, optional kept project path, and report object.

## Host locations and token forwarding

| Host        | Project Skills                         | User Skills                                  | Project MCP               | User MCP                           |
| ----------- | -------------------------------------- | -------------------------------------------- | ------------------------- | ---------------------------------- |
| Claude Code | `.claude/skills/badger-WORKFLOW_ID`    | `~/.claude/skills/badger-WORKFLOW_ID`        | `.mcp.json`               | `~/.claude.json`                   |
| Codex       | `.agents/skills/badger-WORKFLOW_ID`    | `~/.agents/skills/badger-WORKFLOW_ID`        | `.codex/config.toml`      | `~/.codex/config.toml`             |
| WorkBuddy   | `.codebuddy/skills/badger-WORKFLOW_ID` | `~/.codebuddy/skills/badger-WORKFLOW_ID`     | `.mcp.json`               | `~/.codebuddy/.mcp.json`           |
| Antigravity | `.agents/skills/badger-WORKFLOW_ID`    | `~/.gemini/config/skills/badger-WORKFLOW_ID` | `.agents/mcp_config.json` | `~/.gemini/config/mcp_config.json` |
| Generic     | `--skills-dir` + `/badger-WORKFLOW_ID` | `--skills-dir` + `/badger-WORKFLOW_ID`       | `--mcp-json` (optional)   | `--mcp-json` (optional)            |

Dashboard setup generates a blank token field for direct entry in a private host
configuration. Manual installation supports environment forwarding. Assisted
Operator installation uses the operating system credential store.

The generic host installs the package into a skills directory selected with
`--skills-dir DIR`, resolved against the project or user root for the selected
scope, and writes no MCP configuration by default. With `--mcp-json PATH` it
adds a standard `mcpServers.badger` entry to that JSON file and removes only its
own entry on uninstall. It never claims ownership of a file it did not create,
refuses malformed JSON, and has no token forwarding of its own: its MCP entry
uses the ordinary `env` options.
WorkBuddy's documented CodeBuddy-compatible project
mode and preferred `.mcp.json` locations are used; deprecated `mcp.json` files are
not modified. Codex project MCP configuration requires a trusted project.

References: [Codex MCP](https://developers.openai.com/codex/mcp/),
[Codex Skills](https://developers.openai.com/codex/skills/),
[Claude MCP](https://code.claude.com/docs/en/mcp),
[WorkBuddy project mode](https://www.codebuddy.cn/docs/workbuddy/From-Beginner-to-Expert-Guide/Function-Description/Project),
[CodeBuddy MCP](https://www.codebuddy.cn/docs/cli/mcp).
The filesystem, SDK and browser checks establish adapter/protocol behavior;
they do not claim manual validation in those three host applications.
The [laptop validation procedure](../../docs/laptop-host-validation.md) covers
macOS and PowerShell commands, app configuration checks, actual Runs and a
separate MCP feature probe.

## Host descriptors

Host knowledge is data: each file in `src/hosts/` exports one `HostDescriptor`
from `src/hosts/types.ts`. The installer is host-agnostic; preview, commit,
uninstall, digest, conflict and lock logic all read the descriptor.

```ts
export interface HostDescriptor {
  id: string;
  displayName: string;
  scopes: readonly InstallScope[];
  skillsDirectory(scope: InstallScope, roots: HostRoots): string;
  mcp?: {
    configurationPath(
      scope: InstallScope,
      roots: HostRoots,
    ): string | undefined;
    format: "json" | "toml";
    entry(options: McpEntryOptions): HostMcpEntry;
  };
  tokenForwarding: "environment" | "credential-store" | "none";
  trial?: { argv: readonly string[]; prompt: "argv" | "stdin" };
}
```

`src/hosts/index.ts` exports the registry as `hosts`, plus `resolveHost(id)`,
`listHosts()`, and `registerHost(descriptor)` for tests. `configurationPath`
returns `undefined` when the target writes no MCP configuration. `format`
selects the JSON or TOML editor; `entry(options)` returns the host-specific
entry value and standalone rendering. `tokenForwarding` describes how the host
receives the Operator credential: `environment` hosts forward `BADGER_TOKEN`
(or the credential store through the environment), `credential-store` hosts
use the operating system credential store, and `none` writes no forwarding.

To add a host:

1. Add `src/hosts/<id>.ts` exporting its `HostDescriptor`. Take paths and
   configuration shapes from that host's documentation; do not guess.
   A host that reads a plain Agent Skills directory with no MCP configuration
   can use the same behaviour as `generic` with a different default directory.
2. Import the descriptor in `src/hosts/index.ts` and add it to `hosts`.
3. Add its id to `packages/kernel/src/host-ids.json` (exported by
   `@realityjunky/badger/operations` as `operationHosts`). A hosts test asserts
   the registry ids equal that list exactly.
4. Add its fixture or table-driven install/uninstall test in
   `test/descriptors.test.ts`.

Adding Pi, a DeepSeek harness, or another host is then a descriptor plus its
fixture, with no installer code change.

## Public adapter and MCP seam

`previewInstall({target, publication, snapshot, deploymentUrl, command?, args?, profile?})`,
`previewBundleInstall({target, bundle, deploymentUrl?, command?, args?, profile?})`,
and `previewUninstall({target, workflowId})` return a serializable `HostPlan` with
its `preview`. A bundle install without `deploymentUrl` is skills only and leaves
MCP configuration untouched. Every `target` supplies explicit absolute `projectRoot` and
`homeRoot`, a `host` from the descriptor registry, and `scope` (`project`,
`user`). The `generic` target also supplies `skillsDir` and optionally
`mcpJson`. The publication identity is
`{workflowId, publicationId, packageHash}`.
`commitHostPlan(plan, {confirmed:true, digest})` returns the verified
`{packageDirectory, packageHash, action}`. Snapshot hashing remains the kernel's
authority. Ownership is stored under `<selected-root>/.badger/hosts/<host>.json`;
it is not a service record or an authoring state.

The browser-safe `./configuration` export provides `renderMcpConfiguration`,
`localInstallPrompt`, `localInstallCommand`, `localUninstallCommand` and the
descriptor registry (`hosts`, `resolveHost`, `listHosts`). Installer paths come
from descriptor methods. The CLI accepts `--host <id>` from `listHosts()`, and
`--skills-dir DIR` and `--mcp-json PATH` for the generic host.

The Operator MCP profile adds `list_published_workflows`, `install_workflow` and
`uninstall_workflow`. A preview requires exact publication identity and local
target; commits quote the connection's `previewId` and digest after the person's
confirmation. It rechecks current service access and the immutable publication
before committing. Private plans last for that connection. See
[`packages/mcp/README.md`](../mcp/README.md) for tool arguments.

Tests use temporary homes/projects only. `npm test -w packages/hosts` runs the
public filesystem/CLI cases after the root build; the MCP suite drives real
publication and installation through the service and an SDK client.
