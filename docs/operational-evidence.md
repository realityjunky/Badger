# Operational evidence and proposed service objectives

For HTTP measurements use the server's completion records. Group by the bounded `traffic` field. Separate `health`, `api` and `other` requests. Drop cancelled outcomes and 4xx from the availability denominator. Count 5xx against it. Report excluded counts, missing samples and restarts. Use nearest-rank p95 on milliseconds for each window. Dashboard static assets and sign-in traffic belong to the other group. A public probe includes network and proxy time. Keep it separate from server duration. A quiet window without eligible traffic has no availability estimate.

Telemetry defaults to disabled. Set BADGER_TELEMETRY=console for bounded JSON on stderr, including in an offline Operator. Embedders can call `configureTelemetry(openTelemetry(meter))` from `@realityjunky/badger/telemetry`. Use an asynchronous provider with bounded queues and deadlines. Meter instruments include badger.events and badger.durationMs, ageMs, lag, stale, depth and attempt histograms under the same prefix. Never add IDs to metric attributes.

For an authorized incident, hash the exact x-request-id, registration ID or local Run ID with `correlation` and match the corresponding ids field in access-controlled logs. Resolve operation digests from the registry ID. Inspect the Run's recovery flag, last acknowledged sequence, integrity findings, evidence history and gate state through its normal access checks. Match local and registration identities using the Run binding. An HTTP return or a resumed flush does not imply new accepted work.

Administrators and Auditors can sample GET /api/v1/audit-events?diagnostics=1. It returns process exporter counts and queue depth and oldest age for open gates, queued jobs and pending deliveries. Sample once a minute. Missing samples, counter resets or exporter drops mark affected windows incomplete. Keep application and worker observations separate. Validate accepted counts against durable job and delivery rows. Console output is best effort and can be lost at process exit.

| Proposed indicator | Denominator and window | Example alert |
| --- | --- | --- |
| HTTP availability and latency | All completed HTTP requests over 30 days, excluding client errors and cancelled requests. Count 5xx as unavailable. | Below 99.9% available or p95 above 750 ms over 15 min with 100 requests |
| Worker delay | Workflow claims over 24 h, including retries. Age from enqueue to claim | p95 over 120 s or any stale acceptance |
| Delivery reliability | Outbox claims over 24 h. Group outcomes by delivery ID for final disposition | Over 1% terminal failures or oldest queued over 10 min |
| Human gate delivery | Delivered decisions over 24 h with synchronized clocks, measured from acceptedAt to submission. Track pending gate age separately | p95 over 120 s while connected |
| Mirror catch-up | Operator samples with pending reports over 15 min. Lag counts unacknowledged events | More than 5% over 100 events or 3 consecutive retries |
| Recovery and admission | Attempts by area over 24 h, grouping retries by Run and action | More than 1% failed or blocked with 100 attempts |
| Evidence freshness | Authorized lineage reads over 24 h | More than 5% contain stale evidence. Investigate incomplete views separately |

These are proposed thresholds. Synthetic tests and a point-in-time deployment check establish no production observation window.

The [Phase 5 acceptance record](archive/phase5-acceptance-matrix.md) lists local exporter saturation results, test durations and limits. Report synchronization lag is measured in unacknowledged events. Sample gate age from the server and delivery latency from the receiving host. Clock skew, disconnected hosts and missing observations affect those measurements.
