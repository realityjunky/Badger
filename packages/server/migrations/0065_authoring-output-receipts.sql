alter table accepted_authoring_outputs add column receipt jsonb,
  add constraint accepted_output_receipt check (receipt is null or (
    receipt->>'schemaRevision' = '1' and receipt->>'generationId' = package_id
    and receipt->>'revision' = revision::text and receipt->>'lane' = lane_id
    and receipt->>'protocolHash' ~ '^[a-f0-9]{64}$'
    and receipt->>'authoringInputHash' ~ '^[a-f0-9]{64}$'
    and receipt->>'outputHash' ~ '^[a-f0-9]{64}$'
    and receipt->>'authoredMaterialHash' ~ '^[a-f0-9]{64}$'
  ) is true);

alter table mapped_package_outputs add column receipt jsonb,
  add constraint mapped_output_receipt check (receipt is null or (
    receipt->>'schemaRevision' = '1' and receipt->>'generationId' = package_id
    and receipt->>'revision' = revision::text and receipt->>'lane' = lane_id
    and receipt->>'protocolHash' ~ '^[a-f0-9]{64}$'
    and receipt->>'authoringInputHash' ~ '^[a-f0-9]{64}$'
    and receipt->>'outputHash' ~ '^[a-f0-9]{64}$'
    and receipt->>'authoredMaterialHash' ~ '^[a-f0-9]{64}$'
  ) is true);

create trigger mapped_package_outputs_no_truncate before truncate on mapped_package_outputs
  for each statement execute function refuse_questionnaire_revision_change();
