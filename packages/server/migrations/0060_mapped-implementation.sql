-- A working file originates either in a pre-build map revision or in an
-- assigned implementation job. Existing rows keep their job attribution.
alter table package_implementation_files
  alter column job_id drop not null,
  add column map_revision integer,
  add foreign key (workflow_version_id, map_revision)
    references working_dossier_revisions(workflow_version_id, revision),
  add check ((job_id is null) <> (map_revision is null));
