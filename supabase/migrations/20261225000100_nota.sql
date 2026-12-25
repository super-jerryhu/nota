-- Local-only application schema. Runtime credentials are provisioned outside migrations.
do $$
begin
  if not exists (select from pg_roles where rolname = 'nota_app') then
    create role nota_app login noinherit nosuperuser nocreatedb nocreaterole noreplication nobypassrls;
  elsif exists (select from pg_roles where rolname = 'nota_app' and
                (rolsuper or rolbypassrls or rolcreaterole or rolcreatedb or rolreplication)) then
    raise exception 'nota_app must be a restricted role';
  end if;
end $$;

create schema nota;
revoke all on schema nota from public, anon, authenticated;
grant usage on schema nota to nota_app;

create table nota.daily_usage (
  user_id uuid not null references auth.users(id) on delete cascade,
  business_day date not null,
  used integer not null default 0 check (used >= 0),
  reserved integer not null default 0 check (reserved >= 0),
  primary key (user_id, business_day),
  check (used + reserved <= 10)
);

create table nota.runs (
  user_id uuid not null references auth.users(id) on delete cascade,
  request_id uuid not null,
  mode text not null check (mode in ('ai', 'save')),
  created_at timestamptz not null,
  deadline timestamptz not null,
  business_day date not null,
  status text not null check (status in ('processing', 'completed', 'partial', 'failed')),
  charge text not null check (charge in ('reserved', 'used', 'released', 'free')),
  error_message text,
  primary key (user_id, request_id),
  check ((mode = 'save' and charge = 'free' and status = 'completed')
    or (mode = 'ai' and (
      (charge = 'reserved' and status = 'processing')
      or (charge = 'used' and status in ('processing', 'completed', 'partial'))
      or (charge = 'released' and status = 'failed')
    )))
);
create index runs_recent on nota.runs(user_id, created_at desc);
create index runs_pending on nota.runs(user_id, deadline) where status = 'processing';

create table nota.notes (
  user_id uuid not null,
  request_id uuid not null,
  body text not null check (length(body) between 1 and 8000),
  time_zone text not null,
  summary text,
  suggestions text[] not null default '{}',
  pending_reminder text,
  primary key (user_id, request_id),
  foreign key (user_id, request_id) references nota.runs on delete cascade
);

create table nota.actions (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null,
  request_id uuid not null,
  kind text not null check (kind in ('todo','reminder')),
  title text not null check (length(title) between 1 and 300),
  due_at timestamptz,
  unique (user_id, request_id, kind),
  foreign key (user_id, request_id) references nota.notes on delete cascade,
  check ((kind = 'reminder') = (due_at is not null))
);

-- Even a query that omits its ownership filter is confined to this transaction's user.
do $$
declare
  rel regclass;
begin
  foreach rel in array array['nota.daily_usage'::regclass, 'nota.runs'::regclass,
                              'nota.notes'::regclass, 'nota.actions'::regclass]
  loop
    execute format('revoke all on %s from public, anon, authenticated, nota_app', rel);
    execute format('grant select, insert on %s to nota_app', rel);
    execute format('alter table %s enable row level security', rel);
    execute format($policy$
      create policy owner_only on %s to nota_app
      using (user_id = nullif(current_setting('nota.user_id', true), '')::uuid)
      with check (user_id = nullif(current_setting('nota.user_id', true), '')::uuid)
    $policy$, rel);
  end loop;
end $$;

grant update (used, reserved) on nota.daily_usage to nota_app;
grant update (status, charge, error_message) on nota.runs to nota_app;
grant update (summary, suggestions, pending_reminder) on nota.notes to nota_app;
