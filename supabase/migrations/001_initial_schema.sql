-- Meetflow initial schema. Public booking access is mediated by Netlify Functions;
-- browser roles never receive direct anonymous policies for booking or credentials.

create extension if not exists btree_gist;
create extension if not exists citext;
create extension if not exists pgcrypto;

create type public.location_type as enum ('google_meet');

create type public.booking_status as enum (
  'calendar_pending',
  'confirmed',
  'cancelled',
  'reschedule_pending',
  'failed'
);

create type public.connection_status as enum (
  'connected',
  'reauthorization_required',
  'disconnected'
);

create type public.exception_kind as enum ('blocked', 'available');
create type public.question_type as enum ('text', 'textarea');
create type public.booking_operation_kind as enum ('create', 'cancel', 'reschedule');
create type public.booking_operation_status as enum ('pending', 'succeeded', 'failed');

create function public.set_updated_at()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  new.updated_at = now();
  return new;
end;
$$;

create table public.users (
  id uuid primary key references auth.users(id) on delete cascade,
  display_name text not null check (char_length(display_name) between 1 and 120),
  email citext not null unique check (char_length(email) between 3 and 254),
  time_zone text not null check (char_length(time_zone) between 1 and 64),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create table public.calendar_connections (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null unique references public.users(id) on delete cascade,
  provider text not null check (provider = 'google'),
  status public.connection_status not null default 'disconnected',
  calendar_id text not null default 'primary' check (calendar_id = 'primary'),
  refresh_token_ciphertext bytea,
  refresh_token_iv bytea,
  refresh_token_tag bytea,
  encryption_key_version smallint check (encryption_key_version > 0),
  scope_set text[] not null default '{}',
  provider_subject text check (char_length(provider_subject) <= 255),
  expires_at timestamptz,
  last_error_code text check (char_length(last_error_code) <= 100),
  last_verified_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  check (
    (status = 'connected') = (
      refresh_token_ciphertext is not null
      and refresh_token_iv is not null
      and refresh_token_tag is not null
      and encryption_key_version is not null
    )
  )
);

comment on column public.calendar_connections.expires_at is
  'Historical provider field name. Stores the last successful token refresh or verification time for health monitoring; access tokens are never persisted.';

create table public.oauth_authorization_states (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references public.users(id) on delete cascade,
  state_hash bytea not null unique,
  purpose text not null check (purpose = 'google_calendar_connect'),
  expires_at timestamptz not null,
  used_at timestamptz,
  created_at timestamptz not null default now(),
  check (expires_at > created_at)
);

create index oauth_authorization_states_expiry_idx
  on public.oauth_authorization_states (expires_at);

create table public.event_types (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references public.users(id) on delete cascade,
  slug text not null unique
    check (slug ~ '^[a-z0-9]+(-[a-z0-9]+)*$' and char_length(slug) between 3 and 80),
  title text not null check (char_length(title) between 1 and 120),
  description text not null default '' check (char_length(description) <= 2000),
  duration_minutes smallint not null check (duration_minutes between 5 and 240 and duration_minutes % 5 = 0),
  buffer_minutes smallint not null default 0 check (buffer_minutes between 0 and 120 and buffer_minutes % 5 = 0),
  location_type public.location_type not null default 'google_meet',
  time_zone text not null check (char_length(time_zone) between 1 and 64),
  minimum_notice_minutes integer not null default 0 check (minimum_notice_minutes between 0 and 43200),
  booking_window_days smallint not null default 60 check (booking_window_days between 1 and 365),
  max_bookings_per_day smallint not null default 5 check (max_bookings_per_day between 1 and 50),
  is_active boolean not null default false,
  deleted_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create index event_types_owner_idx
  on public.event_types (user_id, updated_at desc)
  where deleted_at is null;

create table public.availability_rules (
  id uuid primary key default gen_random_uuid(),
  event_type_id uuid not null references public.event_types(id) on delete cascade,
  weekday smallint not null check (weekday between 0 and 6),
  start_time time not null check (extract(minute from start_time)::integer % 5 = 0),
  end_time time not null check (extract(minute from end_time)::integer % 5 = 0 and start_time < end_time),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (event_type_id, weekday, start_time, end_time)
);

create table public.availability_exceptions (
  id uuid primary key default gen_random_uuid(),
  event_type_id uuid not null references public.event_types(id) on delete cascade,
  exception_date date not null,
  kind public.exception_kind not null,
  label text check (char_length(label) <= 120),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (event_type_id, exception_date)
);

create table public.availability_exception_intervals (
  id uuid primary key default gen_random_uuid(),
  exception_id uuid not null references public.availability_exceptions(id) on delete cascade,
  start_time time not null check (extract(minute from start_time)::integer % 5 = 0),
  end_time time not null check (extract(minute from end_time)::integer % 5 = 0 and start_time < end_time),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (exception_id, start_time, end_time)
);

create table public.booking_questions (
  id uuid primary key default gen_random_uuid(),
  public_id text not null unique check (public_id ~ '^[A-Za-z0-9_-]+$' and char_length(public_id) between 20 and 128),
  event_type_id uuid not null references public.event_types(id) on delete cascade,
  label text not null check (char_length(label) between 1 and 200),
  type public.question_type not null,
  required boolean not null default false,
  position smallint not null check (position between 0 and 9),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (event_type_id, position)
);

create table public.bookings (
  id uuid primary key default gen_random_uuid(),
  public_id text not null unique check (public_id ~ '^[A-Za-z0-9_-]+$' and char_length(public_id) between 20 and 128),
  event_type_id uuid not null references public.event_types(id) on delete restrict,
  host_user_id uuid not null references public.users(id) on delete restrict,
  guest_name text not null check (char_length(guest_name) between 1 and 120),
  guest_email citext not null check (char_length(guest_email) between 3 and 254),
  start_at timestamptz not null,
  end_at timestamptz not null check (end_at > start_at),
  buffer_until timestamptz not null check (buffer_until >= end_at),
  reserved_range tstzrange generated always as (tstzrange(start_at, buffer_until, '[)')) stored,
  status public.booking_status not null,
  idempotency_key uuid not null,
  request_fingerprint bytea not null check (octet_length(request_fingerprint) = 32),
  confirmation_secret_hash bytea not null check (octet_length(confirmation_secret_hash) = 32),
  google_event_id text unique,
  google_conference_request_id text not null unique check (char_length(google_conference_request_id) between 5 and 1024),
  meet_url text check (meet_url is null or meet_url ~ '^https://'),
  provider_operation_attempts smallint not null default 0 check (provider_operation_attempts between 0 and 3),
  provider_deadline_at timestamptz not null,
  last_provider_error_code text check (char_length(last_provider_error_code) <= 100),
  replaces_booking_id uuid references public.bookings(id) on delete restrict,
  replaced_by_booking_id uuid references public.bookings(id) on delete restrict,
  cancel_reason text check (char_length(cancel_reason) <= 500),
  cancelled_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  check (provider_deadline_at > created_at and provider_deadline_at <= created_at + interval '2 minutes'),
  check (replaces_booking_id is null or replaces_booking_id <> id),
  check (replaced_by_booking_id is null or replaced_by_booking_id <> id),
  check (replaces_booking_id is null or replaced_by_booking_id is null)
);

create unique index bookings_event_idempotency_idx
  on public.bookings (event_type_id, idempotency_key);

create index bookings_host_start_idx
  on public.bookings (host_user_id, start_at desc);

create index bookings_event_start_idx
  on public.bookings (event_type_id, start_at);

create index bookings_pending_deadline_idx
  on public.bookings (provider_deadline_at)
  where status = 'calendar_pending';

create unique index bookings_replaces_booking_idx
  on public.bookings (replaces_booking_id)
  where replaces_booking_id is not null;

create unique index bookings_replaced_by_booking_idx
  on public.bookings (replaced_by_booking_id)
  where replaced_by_booking_id is not null;

alter table public.bookings add constraint bookings_no_host_time_overlap
  exclude using gist (
    host_user_id with =,
    reserved_range with &&
  )
  where (status in ('calendar_pending', 'confirmed', 'reschedule_pending'));

create function public.enforce_booking_replacement_link()
returns trigger
language plpgsql
set search_path = ''
as $$
declare
  linked_booking_id uuid;
begin
  if new.replaces_booking_id is not null then
    select replaced_by_booking_id
      into linked_booking_id
      from public.bookings
      where id = new.replaces_booking_id;

    if linked_booking_id is distinct from new.id then
      raise exception 'replacement booking link must be reciprocal';
    end if;
  end if;

  if new.replaced_by_booking_id is not null then
    select replaces_booking_id
      into linked_booking_id
      from public.bookings
      where id = new.replaced_by_booking_id;

    if linked_booking_id is distinct from new.id then
      raise exception 'replaced booking link must be reciprocal';
    end if;
  end if;

  return null;
end;
$$;

create constraint trigger bookings_replacement_link_check
after insert or update of replaces_booking_id, replaced_by_booking_id on public.bookings
deferrable initially deferred
for each row
execute function public.enforce_booking_replacement_link();

create table public.booking_answers (
  id uuid primary key default gen_random_uuid(),
  booking_id uuid not null references public.bookings(id) on delete cascade,
  booking_question_id uuid not null references public.booking_questions(id) on delete restrict,
  value text not null check (char_length(value) <= 2000),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (booking_id, booking_question_id)
);

create table public.booking_operations (
  id uuid primary key default gen_random_uuid(),
  booking_id uuid not null references public.bookings(id) on delete cascade,
  kind public.booking_operation_kind not null,
  status public.booking_operation_status not null default 'pending',
  idempotency_key uuid not null unique,
  attempts smallint not null default 0 check (attempts between 0 and 3),
  last_error_code text check (char_length(last_error_code) <= 100),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create index booking_operations_pending_idx
  on public.booking_operations (created_at)
  where status = 'pending';

create table public.audit_logs (
  id uuid primary key default gen_random_uuid(),
  actor_user_id uuid references public.users(id) on delete set null,
  subject_type text not null check (char_length(subject_type) between 1 and 100),
  subject_id uuid,
  action text not null check (char_length(action) between 1 and 100),
  request_id text check (char_length(request_id) <= 100),
  metadata jsonb not null default '{}'::jsonb,
  created_at timestamptz not null default now()
);

create index audit_logs_subject_idx
  on public.audit_logs (subject_type, subject_id, created_at desc);

create trigger users_set_updated_at
before update on public.users
for each row execute function public.set_updated_at();

create trigger calendar_connections_set_updated_at
before update on public.calendar_connections
for each row execute function public.set_updated_at();

create trigger event_types_set_updated_at
before update on public.event_types
for each row execute function public.set_updated_at();

create trigger availability_rules_set_updated_at
before update on public.availability_rules
for each row execute function public.set_updated_at();

create trigger availability_exceptions_set_updated_at
before update on public.availability_exceptions
for each row execute function public.set_updated_at();

create trigger availability_exception_intervals_set_updated_at
before update on public.availability_exception_intervals
for each row execute function public.set_updated_at();

create trigger booking_questions_set_updated_at
before update on public.booking_questions
for each row execute function public.set_updated_at();

create trigger bookings_set_updated_at
before update on public.bookings
for each row execute function public.set_updated_at();

create trigger booking_answers_set_updated_at
before update on public.booking_answers
for each row execute function public.set_updated_at();

create trigger booking_operations_set_updated_at
before update on public.booking_operations
for each row execute function public.set_updated_at();

alter table public.users enable row level security;
alter table public.calendar_connections enable row level security;
alter table public.oauth_authorization_states enable row level security;
alter table public.event_types enable row level security;
alter table public.availability_rules enable row level security;
alter table public.availability_exceptions enable row level security;
alter table public.availability_exception_intervals enable row level security;
alter table public.booking_questions enable row level security;
alter table public.bookings enable row level security;
alter table public.booking_answers enable row level security;
alter table public.booking_operations enable row level security;
alter table public.audit_logs enable row level security;

create policy users_select_own on public.users
for select to authenticated
using (id = auth.uid());

create policy users_update_own on public.users
for update to authenticated
using (id = auth.uid())
with check (id = auth.uid());

create policy event_types_select_own on public.event_types
for select to authenticated
using (user_id = auth.uid());

create policy event_types_insert_own on public.event_types
for insert to authenticated
with check (user_id = auth.uid());

create policy event_types_update_own on public.event_types
for update to authenticated
using (user_id = auth.uid())
with check (user_id = auth.uid());

create policy event_types_delete_own on public.event_types
for delete to authenticated
using (user_id = auth.uid());

create policy availability_rules_owner_access on public.availability_rules
for all to authenticated
using (
  exists (
    select 1 from public.event_types event_type
    where event_type.id = availability_rules.event_type_id
      and event_type.user_id = auth.uid()
  )
)
with check (
  exists (
    select 1 from public.event_types event_type
    where event_type.id = availability_rules.event_type_id
      and event_type.user_id = auth.uid()
  )
);

create policy availability_exceptions_owner_access on public.availability_exceptions
for all to authenticated
using (
  exists (
    select 1 from public.event_types event_type
    where event_type.id = availability_exceptions.event_type_id
      and event_type.user_id = auth.uid()
  )
)
with check (
  exists (
    select 1 from public.event_types event_type
    where event_type.id = availability_exceptions.event_type_id
      and event_type.user_id = auth.uid()
  )
);

create policy availability_exception_intervals_owner_access on public.availability_exception_intervals
for all to authenticated
using (
  exists (
    select 1
    from public.availability_exceptions exception
    join public.event_types event_type on event_type.id = exception.event_type_id
    where exception.id = availability_exception_intervals.exception_id
      and event_type.user_id = auth.uid()
  )
)
with check (
  exists (
    select 1
    from public.availability_exceptions exception
    join public.event_types event_type on event_type.id = exception.event_type_id
    where exception.id = availability_exception_intervals.exception_id
      and event_type.user_id = auth.uid()
  )
);

create policy booking_questions_owner_access on public.booking_questions
for all to authenticated
using (
  exists (
    select 1 from public.event_types event_type
    where event_type.id = booking_questions.event_type_id
      and event_type.user_id = auth.uid()
  )
)
with check (
  exists (
    select 1 from public.event_types event_type
    where event_type.id = booking_questions.event_type_id
      and event_type.user_id = auth.uid()
  )
);

create policy bookings_select_own on public.bookings
for select to authenticated
using (host_user_id = auth.uid());

create policy booking_answers_select_own on public.booking_answers
for select to authenticated
using (
  exists (
    select 1 from public.bookings booking
    where booking.id = booking_answers.booking_id
      and booking.host_user_id = auth.uid()
  )
);

create policy booking_operations_select_own on public.booking_operations
for select to authenticated
using (
  exists (
    select 1 from public.bookings booking
    where booking.id = booking_operations.booking_id
      and booking.host_user_id = auth.uid()
  )
);

-- calendar_connections, oauth_authorization_states, and audit_logs intentionally
-- have no authenticated browser policies. Netlify Functions use purpose-specific
-- server-side repository code after session and ownership validation.
