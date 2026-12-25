-- Keep questions in the existing metered AI run, never index them as evidence.
alter table nota.notes
  add column is_question boolean not null default false,
  add column sources jsonb not null default '[]' check (jsonb_typeof(sources) = 'array'),
  add column progress jsonb not null default '[]' check (jsonb_typeof(progress) = 'array'),
  add constraint question_read_only check (not is_question or pending_reminder is null);
grant update (sources, progress) on nota.notes to nota_app;
