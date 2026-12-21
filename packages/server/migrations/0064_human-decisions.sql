create trigger gate_confirmation_evidence_immutable
  before update of id,workflow_version_id,gate,actor_id,confirmed_at,bound_hashes,confirmation_hash,request_id,result
  or delete or truncate on gate_confirmations
  for each statement execute function refuse_publication_evidence_change();

alter table run_gate_answers add constraint attested_run_decision check (
  not (answer ? 'decision') or (
    answer #>> '{decision,schemaRevision}' = '1'
    and answer #>> '{decision,decisionId}' = gate_id
    and answer #>> '{decision,attestation,actorId}' = actor_id
    and answer #>> '{decision,attestation,requestId}' = request_id
    and answer #>> '{decision,confirmationHash}' = confirmation_hash
  ) is true
);

alter table gate_confirmations add constraint attested_workflow_decision check (
  (result #> '{confirmation,decision}') is null or (
    result #>> '{confirmation,decision,schemaRevision}' = '1'
    and result #>> '{confirmation,decision,attestation,targetId}' = id
    and result #>> '{confirmation,decision,attestation,actorId}' = actor_id
    and result #>> '{confirmation,decision,attestation,requestId}' = request_id
    and result #>> '{confirmation,decision,confirmationHash}' = confirmation_hash
  ) is true
);
