# Observe operations independently of committed records

The kernel owns the bounded observation vocabulary and the optional adapter port. Adapters provide context at HTTP close, command return, worker commit or failed synchronization. A completed HTTP request cannot prove a domain transition. Only the job and delivery writers emit accepted work after commit. Keep audit, notification insertion and idempotency inside their original transactions.

Use one process-local queue of 128 records and at most one outstanding export. Drop excess observations. Meter labels contain only enumerated area and outcome. Fixed correlation fields are SHA-256 prefixes, never free-form attributes. A digest can still identify a known subject, so protect logs and limit retention. The hosted public runtime wrapper observes commands without changing the standalone runtime bundle.

Operators may choose stderr or supply an existing OpenTelemetry meter. Configure collectors outside Badger. Export functions must yield promptly. A blocking synchronous extension in the application process cannot be isolated by a promise. A hung asynchronous exporter consumes one slot and eventually drops events. Neither queue contents nor exporter counters are durable.
