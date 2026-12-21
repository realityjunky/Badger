# Keep Authoring Session commands in the kernel

Accepted for Phase 3, milestone B. Extends ADRs 0031, 0047, 0048, 0055–0059,
0065, 0067, 0072 and 0073.

## Decision

The kernel's [Authoring Session](../../packages/kernel/src/authoring/session.ts)
uses the existing session gateway for readiness, eligibility, recording and
assembly. Prepare projects the session or replays its history in a disposable
namespace. Dispatch derives a lane target. Claim checks it against current
work. Submit validates inline content, pinned inputs and review votes. Review
reports blockers. Accept records confirmed work. Supersede identifies a
stale target. Assemble applies the existing staged package checks.

A target binds the generation, lane, prior material, upstream materials
and any companion writing and review work. An unrelated lane can finish
without invalidating it. The job revision and exclusive lease still protect
each editing session. The dashboard and MCP echo the target where available.
Earlier clients can use the stored target. The server reconstructs it from
the locked job and checks current eligibility.

[Migration 0065](../../packages/server/migrations/0065_authoring-output-receipts.sql)
adds a receipt to both immutable output tables. The output, record revision,
protocol, material and authoring input must agree on replay. Rows from older
builds have no stored receipt and retain their original output and revision.
The initial mapped records come from generation. A quick session stages
writing and its matching review together under the confirmed build. It
grants no Agent authority to approve a package. Full review continues to
require separate votes. Prefix reuse supplies writing only.

The [transaction adapter](../../packages/server/src/authoring-session.ts)
reads both histories in revision order. It saves receipts on the same
connection as the Creator pointer, Drafting job, audit and notifications.
The mapped assembly savepoint keeps the last saved draft and claim available
for a finding-directed repair. A transaction failure discards the proposed
pointer. A retry starts from a new namespace. Abandoned directories may need
cleanup. Restore the matching project storage together with the database.

A second session table would require synchronization with the Creator state
and Job Contract. Keeping one lease and one authoritative revision preserves
legacy jobs, local commands and the six-lane protocol hash.
