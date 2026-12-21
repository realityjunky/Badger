# Recover collaboration jobs under the original input identity

**Status** · Accepted for Phase 2, milestone A.

## What already owned work

| Work | Existing record and acceptance | Failure to guard against |
| --- | --- | --- |
| Drafting | A person or Agent edits one leased revision under the workflow and version locks. A signed-in person confirms a separate decision. | Reclaiming an old copy or counting a normal edit as a failed retry. |
| Source check | The current check points at one job for a pin set. | A late process could overwrite shared Skill files even if its database update lost the race. The same pins can also recur. |
| Initialization and generation | Under the version lock the kernel checks approved evidence and writes a private namespace. The database commits the Creator bytes and package pointer. | Reusing a worker name or attempt directory, or holding the job lock against its own heartbeat. |
| Evaluation | Certification runs outside the transaction in an attempt directory. The report and package checks commit together. | An expired worker could retain evidence before takeover. A superseded report must stay out of readiness. |
| Delivery | A reserved robot posts outside the claim transaction. | A late acknowledgement could change the robot pause, even after losing ownership. |

## Decision

Keep one writable lifecycle per job. The server's [Job Contract](../../packages/server/src/jobs.ts)
projects the existing typed records. [Migration 0062](../../packages/server/migrations/0062_durable-job-kernel.sql)
keeps their IDs, revisions, statuses and lease ownership. Duplicating these in a second queue
would create two places to cancel or renew a claim. Schema revision 1 selects the retry
policy. Preserve its meaning for in-flight jobs when changing policy.

Use the original dependency hash for drafting and the latest saved result hash for
review. The separate context hash still protects the whole handoff. The optional
`requestId` on a new drafting request is scoped to requester and Workflow version.
An identical request returns the same job in its current state. A changed target
conflicts. Omitting the key keeps intentional multiple drafts possible. A draft
without a request ID uses the durable job ID for delivery. Sign-off still has
its own immutable replay record and confirmation digest.

Automatic workflow work binds all persisted input references including pins,
approved proposal and generation confirmations, replacement and Creator hashes,
and the evaluation package identity. The requester's unique request ID identifies
confirmed work. A pin mutation creates its own source-check job. The latest check's
job ID also has to match. Notification actions use one key per robot, with the
delivery ID identifying independent tests and reminders. SQL computes SHA-256
over UTF-8 JSONB array text for these storage fingerprints, including the original
prepared message for a Delivery. Each terminal digest binds the input, status,
persisted outcome or sent content, and error. Evaluation includes the kernel
canonical hash of the retained report. Storage fingerprints have no role in
runtime identity or human confirmation.

## Recovery and retention

- Interactive claims count sessions without a retry cap. Only editing activity
  moves the 30-minute deadline. Recovery on reconciliation returns saved work to
  review or an empty job to the queue. Changed evidence cancels the affected work.
- [Workflow workers](../../packages/server/src/workflow-jobs.ts) lock the version before
  accepting results. The worker ID and claim revision fence every automatic
  renewal, progress update and completion. The final write checks the live deadline
  again. Losing that check rolls back the whole attempted acceptance. Replaying a
  completed claim reads the committed row without repeating domain work or audit.
- Automatic leases default to 60 seconds with a heartbeat at one third of the
  duration. Expired work can be reclaimed immediately. The polling worker retries
  unexpected execution or transaction failures after one and two seconds. A third
  failure or lost lease is terminal. Domain rejections and failed checks retain
  their own outcomes. They do not authorize another generation or replacement.
- Source checks stage files privately and promote only under the version lock.
  Filesystem changes cannot roll back with SQL. A failed promotion leaves a
  rebuildable cache and no accepted check. A later attempt materializes the pinned
  files again. Disposable directories left by process death may require cleanup.
- A running evaluation invalidated during certification may archive one
  superseded report through its original unexpired lease. Cancellation stays
  final and the report never satisfies readiness.
- Delivery claims last 30 seconds. Five ordinary failures exhaust retries with
  exponential delays from 3.1 seconds. Rate limits use a separate 60-response
  budget and wait at least a minute. Delivery acceptance is local to the database.
- Job results and audit evidence follow the owning records' retention. There is
  no new purge or historical audit synthesis. Legacy attempt counters start from
  known active claims or recorded starts. Backups must include the matching
  storage tree. Clocks on server and worker hosts must agree.

This extends [source checks](0015-pinned-skill-versions-and-source-check-jobs.md),
[initialization](0027-transactional-proposal-initialization.md),
[generation](0030-transactional-package-generation.md),
[evaluation](0032-isolated-immutable-evaluations.md) and
[editing sessions](0048-exclusive-dashboard-review-sessions.md).
WorkflowRuntime and the kernel keep their existing authority.
