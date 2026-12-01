create table skill_effect_review_handoffs (
  id text primary key,
  workflow_version_id text not null references workflow_versions(id),
  uploader_id text not null references people(id),
  selection jsonb not null check (jsonb_typeof(selection) = 'array'),
  created_by text not null references people(id),
  created_at timestamptz not null,
  confirmed_at timestamptz
);

create table skill_effect_review_corrections (
  id text primary key,
  sequence bigint generated always as identity,
  workflow_version_id text not null references workflow_versions(id),
  skill_id text not null,
  source_hash text not null,
  base_revision integer not null,
  actor_id text not null references people(id),
  recorded_at timestamptz not null,
  content jsonb not null,
  foreign key (skill_id, source_hash, base_revision)
    references script_effect_revisions(skill_id, source_hash, revision)
);
create index skill_effect_correction_head on skill_effect_review_corrections
  (workflow_version_id, skill_id, source_hash, base_revision, sequence desc);
