# Certify multi-step checker cases within a separate bounded allowance

ADR 0068 requires replay from entry for every outcome, including recovery
and negative controls. In a 44-Node example, 17 isolated cases took 269 s,
up to 30 s each. The other certification phases already consumed about 148 s.
No individual case may extend its deadline or bypass a prerequisite.

On the service, allow one additional 420 s window for those cases together
and at most 45 s per case. The socket client also observes the remaining
window. The independent host caps each isolated child at 45 s and should
have a slightly longer external deadline for setup and cleanup. Preserve
ADR 0032's 180 s shared budget and 15 s per ordinary adapter, all memory
and output limits, namespace restrictions and evidence requirements. The
maximum combined allowance for certification children is 600 s. A caller
supplying only the original sandbox limits retains those limits.

Observe a transition to a pending human Decision through the committed
action in the isolated Run report. The public Decision projection stays
redacted. An import-only checker starts with a completed disposable source
through preview and admission. Record only receiver transitions in its
coverage. Neither path supplies live authority.
