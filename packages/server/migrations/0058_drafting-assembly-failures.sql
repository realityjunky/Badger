create table drafting_assembly_failures (
  job_id text primary key references drafting_jobs(id) on delete cascade,
  result_hash text not null,
  package_state_hash text not null,
  findings jsonb not null check (jsonb_typeof(findings) = 'array')
);
