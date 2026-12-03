# Bind local host writes to verified publications and reviewed previews

Status: accepted. `packages/hosts` adapts immutable published snapshots to local
Claude Code, Codex and WorkBuddy files at project or user scope. The kernel owns
package verification; the installer never derives packages from mutable current
Authoring state or reimplements authoring/runtime authority.

Local installation runs on the host computer. The dashboard binds the
installation prompt to the publication ID, package hash, host and scope.
The local CLI/MCP downloads and verifies the immutable snapshot, then previews
every persistent write/delete with exact expected and proposed hashes. Commit
requires explicit confirmation and the preview digest. The selected root's
identity and current file contents are checked again.
An exclusive local lock serializes commits and the existing contained atomic
filesystem writer protects each write. This is not a cross-file transaction;
interrupted installations remain visible conflicts requiring review and repair.

An ownership registry records managed packages and the managed MCP entry or the
deployment of a reused entry. An enabled local Badger MCP entry at the selected
host and scope can be reused when its configured deployment matches the
publication's deployment. The registry records only the deployment for that
entry. Its configuration and credentials remain under the user's control.
Uninstall refuses changed packages or unowned files and removes a shared MCP
entry only when the last package with an installer-managed entry is removed.
Uninstall leaves reused entries in place. Other JSON fields and unrelated TOML
text are preserved. Symlink ancestors, special files, hard links and unsafe
package paths are refused.

Manual CLI and MCP installation use the person's separate digest confirmation.
For the installation prompt, the person submits an Operator token on a local
browser form displaying the package hash and install location. This is the local
confirmation for those selections. The installer computes the ordinary preview
and supplies its digest to the same commit check. The form listens on loopback
with a temporary random URL and accepts same-origin token submissions.

Assisted installation saves the Operator token in the operating system's
credential store for installer-managed MCP configurations. Their generated MCP
entry selects that credential source. With a reused entry, the submitted token
authorizes the package download and the active MCP keeps its credential source.
Environment-based configurations continue to forward `BADGER_TOKEN`.
Generated host configuration and private previews contain
only the credential reference. Service review, publication and Run gates still
require their respective signed-in human decisions.
