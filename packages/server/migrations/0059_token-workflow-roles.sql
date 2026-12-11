alter table personal_access_tokens
  add column workflow_roles jsonb;

alter table personal_access_tokens
  add constraint personal_access_tokens_workflow_roles_check check (
    workflow_roles is null or jsonb_typeof(workflow_roles) = 'array'
  );
