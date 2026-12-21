# Keep the inbox and Activity log in the same transaction

**Status** · Accepted for Phase 2, milestone B. Extends
[transactional notifications](0026-transactional-notification-delivery.md)
and [durable collaboration jobs](0072-durable-collaboration-jobs.md).

## Decision

Use [recordTransaction](../../packages/server/src/records.ts) for a new write
and `records(tx, deps)` inside an existing write. SQL, audit and notification
operations share the connection. Write each item at its place in the domain
operation so savepoints, foreign keys, version locks and read-your-writes all
work as before. A transaction that rolls back leaves no visible action,
inbox entry, audit record or accepted result.

Keep the outbox from migration 0021. Audit and inbox defaults obtain the same
transaction-local random UUID. The inbox insert trigger adds the durable
`notification_actions` row even for older producers. The router processes the
oldest outstanding action under a row lock. It prepares messages and marks
the action processed in one transaction. A router crash rolls both back.
The unique action and robot pair prevents a second Delivery on replay.
The network call follows a separate committed Delivery claim.

[Migration 0063](../../packages/server/migrations/0063_notification-outbox.sql)
orders existing actions and deliveries by creation time and ID, then uses
database positions for new work. Positions determine order only. They never
identify an event. Aggregate locks serialize related writes. Independent
writers may commit in either order. A later routed action waits for earlier
work on the same robot, including retries. An unrelated robot can continue.
Test messages and explicit reminders have their own identities and keep
their existing pacing and eligibility checks. A router error can delay
routing of later actions until the next successful pass.

## Recipients and replay

- Gate writers check confirmation replay before recording effects. Run
  gates resolve the actual reviewers and eligible invitations. The record
  adapter never chooses a reviewer or signs a decision.
- A submitted or recovered draft reuses its review item. Reopening it does
  not enqueue a second action for the same draft. An evaluation report
  notifies its starter. Worker activity stores hashes without draft text.
- An Authoring finding event closes the previous notice for that finding
  and informs the Engineer. A repeated request reuses its original
  response. Payloads and private answers stay with the finding.
- Approval opens the Workflow owner's publication gate. Publishing closes
  that gate and informs the Engineer. Finding updates and published package
  notices are informational. They create no pending approval or reminder.
  Existing explicit notification preferences and robot routes still apply.

The router and sender both check eligibility. A channel receives a stable
idempotency key with each attempt. Only the live claim can acknowledge a
Delivery or extend a rate limit. Retries do not replay the originating
operation or its audit. An idempotent recipient can suppress repeated
effects. WeCom may post twice when the first acknowledgement is lost.
A restore from a backup taken before an acknowledgement has the same
limitation. Restore the matching database and storage together, with
old workers stopped. No mechanism can infer effects absent from the backup.

## Recovery drill

Run the [workflow](../../packages/server/test/workflow-sources.test.ts),
[drafting](../../packages/server/test/drafting-jobs.test.ts),
[migration](../../packages/server/test/migrations.test.ts) and
[notification](../../packages/server/test/notifications.test.ts) suites against
PGlite and an isolated Postgres 17 test server. To check a physical process
exit and a logical backup across clusters, use disposable databases, the
HTTP test harness and a recording notification channel.

1. Complete a source check and drain its notifications. Keep the claim,
   result hash, audit count and delivery keys for comparison.
2. Change the pins. Exit a worker process immediately after its claim
   commits. Submit a draft with a stable creation request ID. Exit a second
   process in the channel after recording the delivery key and before
   returning an acknowledgement.
3. Stop the service. Take a custom-format `pg_dump`, preserve matching
   storage, and use `pg_restore --exit-on-error` in a new cluster.
4. Restart on the restored database. Reissue the original drafting request
   and completed claim. Verify the original draft ID, result hash and single
   completion audit. No replacement should claim the interrupted job before
   expiry.
5. Advance past both deadlines. Verify the recovered check finishes on its
   second attempt. Deliver the old claim again and compare its committed
   result. Drain the outbox twice. The unacknowledged post must reuse its
   original key, and previously acknowledged deliveries must stay closed.
