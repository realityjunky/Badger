alter table drafting_jobs
  add column schema_revision integer not null default 1 check (schema_revision = 1),
  add column attempt integer not null default 0 check (attempt >= 0),
  add column heartbeat_at timestamptz,
  add column request_id text,
  add unique(workflow_version_id, requester_id, request_id);

update drafting_jobs set attempt = 1, heartbeat_at = lease_activity_at where status = 'claimed';

create function protect_draft_inputs() returns trigger as $$
begin
  if (new.round_id,new.skill_id,new.question_id,new.parent_question_id,new.locale,new.lane_id,new.package_id)
    is distinct from (old.round_id,old.skill_id,old.question_id,old.parent_question_id,old.locale,old.lane_id,old.package_id)
    or (new.id, new.request_id, new.kind, new.workflow_version_id, new.requester_id, new.context_hash,
      new.input_hash, new.output_schema, new.context_bundle, new.schema_revision)
      is distinct from
     (old.id, old.request_id, old.kind, old.workflow_version_id, old.requester_id, old.context_hash,
      old.input_hash, old.output_schema, old.context_bundle, old.schema_revision)
  then raise exception 'Drafting job inputs are immutable'; end if;
  if (old.result is not null and (new.result, new.result_hash) is distinct from (old.result, old.result_hash))
    or (old.decision is not null and (
      (new.decision, new.review_result, new.review_hash)
        is distinct from (old.decision, old.review_result, old.review_hash)
      or (new.status <> old.status and not (
        old.kind = 'draft-plan' and old.status = 'rejected'
        and new.status = 'cancelled' and new.deleted_at is not null
      ))
    ))
  then raise exception 'Saved drafting evidence is immutable'; end if;
  return new;
end;
$$ language plpgsql;
create trigger drafting_job_inputs before update of id, request_id, kind, workflow_version_id, requester_id,
  context_hash, input_hash, output_schema, context_bundle, schema_revision,
  round_id, skill_id, question_id, parent_question_id, locale, lane_id, package_id,
  result, result_hash, decision, status, review_result, review_hash on drafting_jobs
  for each row execute function protect_draft_inputs();

create function job_digest(value jsonb) returns text
  language sql immutable strict as $$
    select encode(sha256(convert_to(value::text, 'UTF8')), 'hex')
  $$;

alter table workflow_jobs
  add column schema_revision integer not null default 1 check (schema_revision = 1),
  add column input_hash text,
  add column result_hash text,
  add column attempt integer not null default 0 check (attempt >= 0),
  add column heartbeat_at timestamptz,
  add column retry_at timestamptz,
  add column superseded_until timestamptz;

create function workflow_job_contract() returns trigger as $$
declare
  digest text := job_digest(jsonb_build_array(new.schema_revision, new.kind,
    new.workflow_version_id, new.requester_id, new.pins_hash, new.plan_version_hash,
    new.proposal_hash, new.proposal_confirmation_id, new.replace_state_hash,
    new.generation_confirmation_id, new.creator_state_hash, new.evaluation_package_id,
    new.evaluation_package_hash));
begin
  if tg_op = 'UPDATE' and old.input_hash is not null then
    if (old.id, old.request_id, old.input_hash) is distinct from (new.id, new.request_id, digest)
       or old.input_hash <> new.input_hash then
      raise exception 'Workflow job inputs are immutable';
    end if;
    if old.result_hash is not null and (old.status, old.outcome, old.error, old.result_hash)
      is distinct from (new.status, new.outcome, new.error, new.result_hash)
    then raise exception 'Workflow job result is immutable'; end if;
    if old.status = 'running' and new.status = 'cancelled' and new.kind = 'evaluate'
      and new.outcome is null then new.superseded_until := old.lease_until; end if;
  end if;
  new.input_hash := digest;
  new.result_hash := case when new.status in ('succeeded','failed','cancelled') then
    job_digest(jsonb_build_array(digest, new.status, new.outcome, new.error)) end;
  return new;
end;
$$ language plpgsql;
create trigger workflow_job_contract before insert or update of id, kind, requester_id, request_id,
  workflow_version_id, schema_revision, input_hash, pins_hash, plan_version_hash, proposal_hash,
  proposal_confirmation_id, replace_state_hash, generation_confirmation_id, creator_state_hash,
  evaluation_package_id, evaluation_package_hash, status, result_hash, outcome, error
  on workflow_jobs for each row execute function workflow_job_contract();

update workflow_jobs set status = status, attempt = case when started_at is null then 0 else 1 end,
  heartbeat_at = started_at;
alter table workflow_jobs alter column input_hash set not null;

alter table notification_deliveries
  add column schema_revision integer not null default 1 check (schema_revision = 1),
  add column input_hash text,
  add column result_hash text,
  add column heartbeat_at timestamptz;

create function delivery_job_contract() returns trigger as $$
begin
  if tg_op = 'INSERT' or old.input_hash is null then
    new.input_hash := job_digest(jsonb_build_array(new.schema_revision, new.action_id,
      new.workflow_id, new.channel_id, new.robot_key, new.transport, new.item_ids,
      new.language, new.reminder, new.content));
  else
    if (old.id, old.action_id, old.input_hash, old.workflow_id, old.channel_id,
        old.robot_key, old.transport, old.item_ids, old.language, old.reminder)
      is distinct from (new.id, new.action_id, new.input_hash, new.workflow_id, new.channel_id,
        new.robot_key, new.transport, new.item_ids, new.language, new.reminder)
    then raise exception 'Delivery job inputs are immutable'; end if;
    if old.result_hash is not null and (old.status, old.content, old.error, old.result_hash)
      is distinct from (new.status, new.content, new.error, new.result_hash)
    then raise exception 'Delivery job result is immutable'; end if;
  end if;
  new.result_hash := case when new.status in ('sent','failed','cancelled') then
    job_digest(jsonb_build_array(new.input_hash, new.status, new.content, new.error)) end;
  return new;
end;
$$ language plpgsql;
create trigger delivery_job_contract before insert or update on notification_deliveries
  for each row execute function delivery_job_contract();

update notification_deliveries set status = status;
alter table notification_deliveries alter column input_hash set not null;
