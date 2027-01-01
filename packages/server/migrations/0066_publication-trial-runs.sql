create table publication_trial_runs (
  id text primary key,
  workflow_id text not null references workflows (id),
  publication_id text not null references published_packages (id),
  package_hash text not null,
  report_hash text not null,
  host text not null,
  passed boolean not null,
  report jsonb not null,
  transcript_blob_id text not null,
  submitted_by text not null,
  created_at timestamptz not null,
  accepted_by text,
  accepted_at timestamptz,
  unique (publication_id, report_hash)
);

alter table inbox_items drop constraint inbox_items_kind_check;
alter table inbox_items add constraint inbox_items_kind_check check (kind in (
  'gate-ready', 'gate-invalidated', 'question-assigned', 'answer-submitted',
  'restatement-ready', 'question-reopened', 'concern-raised', 'job-submitted',
  'evaluation-finished', 'script-effect-review', 'finding-updated', 'package-published',
  'trial-submitted'
));
alter table personal_robot_routes drop constraint personal_robot_routes_event_check;
alter table personal_robot_routes add constraint personal_robot_routes_event_check check (event in (
  'gate-ready', 'gate-invalidated', 'question-assigned', 'answer-submitted',
  'restatement-ready', 'question-reopened', 'concern-raised', 'job-submitted',
  'evaluation-finished', 'script-effect-review', 'finding-updated', 'package-published',
  'trial-submitted'
));
