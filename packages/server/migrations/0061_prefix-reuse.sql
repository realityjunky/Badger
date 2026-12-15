alter table drafting_jobs add column prefix_reuse jsonb,
  add constraint drafting_jobs_prefix_reuse_check check (
    prefix_reuse is null or (
      jsonb_typeof(prefix_reuse) = 'object'
      and kind = 'authoring-lane' and lane_id = 'workflow-entry'
      and package_id is not null and result is not null and result_hash is not null
    )
  );
