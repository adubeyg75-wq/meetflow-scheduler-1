# Meetflow Database Design

## Database Choice

Supabase PostgreSQL is the source of truth for hosts, event configuration, availability, booking state, idempotency, and audit records. PostgreSQL is required for relational ownership, transactional booking reservation, UTC range exclusion constraints, and row-level security. Supabase Auth manages identity records in `auth.users`; application tables reference that stable ID.

All application migrations live in `supabase/migrations/` beginning in Phase 2. This document specifies the schema before migration files are created.

## Conventions

- Primary keys use `uuid` generated server-side by `gen_random_uuid()`.
- Public identifiers use separate random opaque strings or slugs; private UUIDs are not exposed to public booking consumers.
- UTC instants use `timestamptz`. PostgreSQL stores them as absolute instants; API serializes UTC RFC 3339.
- Local dates use `date`; weekly wall-clock boundaries use `time without time zone`; zones use IANA string `text` constrained by application validation.
- `created_at` and `updated_at` use `timestamptz not null default now()` with a common update trigger.
- Text fields have database length checks in addition to API validation.
- UUID or public ID values are never accepted as ownership proof; every sensitive query also scopes to authenticated owner.

## Extensions And Types

```sql
create extension if not exists pgcrypto;
create extension if not exists btree_gist;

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
```

## Tables

### `users`

One row per `auth.users` identity that has entered the application.

| Column         | Type          | Constraints                                                              |
| -------------- | ------------- | ------------------------------------------------------------------------ |
| `id`           | `uuid`        | Primary key, FK `auth.users(id)` on delete cascade                       |
| `display_name` | `text`        | Not null, 1-120 characters                                               |
| `email`        | `citext`      | Not null, unique, 3-254 characters; copied from verified identity claims |
| `time_zone`    | `text`        | Not null, 1-64 characters; application validates IANA value              |
| `created_at`   | `timestamptz` | Not null default now()                                                   |
| `updated_at`   | `timestamptz` | Not null default now()                                                   |

The database does not treat email as a public lookup key. A Supabase Auth signup/login hook or first verified API access creates this profile idempotently.

### `calendar_connections`

At most one Google Calendar connection per host in the first release. Meetings are created in the provider's `primary` calendar; selecting another calendar is deferred to avoid requesting calendar-list scope.

| Column                     | Type                | Constraints                                                |
| -------------------------- | ------------------- | ---------------------------------------------------------- |
| `id`                       | `uuid`              | Primary key                                                |
| `user_id`                  | `uuid`              | Not null, unique, FK `users(id)` on delete cascade         |
| `provider`                 | `text`              | Not null check `provider = 'google'`                       |
| `status`                   | `connection_status` | Not null                                                   |
| `calendar_id`              | `text`              | Not null default `primary`; provider keyword, never public |
| `refresh_token_ciphertext` | `bytea`             | Nullable, never exposed to browser role                    |
| `refresh_token_iv`         | `bytea`             | Nullable                                                   |
| `refresh_token_tag`        | `bytea`             | Nullable                                                   |
| `encryption_key_version`   | `smallint`          | Nullable, positive                                         |
| `scope_set`                | `text[]`            | Not null default empty array                               |
| `provider_subject`         | `text`              | Nullable, maximum 255                                      |
| `expires_at`               | `timestamptz`       | Nullable; despite its provider-oriented name, tracks the last successful token refresh/verification time for health monitoring, not an access-token expiry |
| `last_error_code`          | `text`              | Nullable, safe provider class only                         |
| `last_verified_at`         | `timestamptz`       | Nullable                                                   |
| `created_at`, `updated_at` | `timestamptz`       | Not null                                                   |

Access tokens are not persisted. Refresh credentials are encrypted with AES-256-GCM before insert. `expires_at` therefore tracks the last successful token refresh/verification time for health monitoring, not an access-token expiry. RLS prevents client selection of all token columns; a server role sees them only through purpose-specific repository functions.

### `oauth_authorization_states`

Short-lived one-time state records for separate Google Calendar authorization.

| Column       | Type          | Constraints                                          |
| ------------ | ------------- | ---------------------------------------------------- |
| `id`         | `uuid`        | Primary key                                          |
| `user_id`    | `uuid`        | Not null, FK `users(id)` on delete cascade           |
| `state_hash` | `bytea`       | Not null, unique; SHA-256 of random state            |
| `purpose`    | `text`        | Not null check `purpose = 'google_calendar_connect'` |
| `expires_at` | `timestamptz` | Not null                                             |
| `used_at`    | `timestamptz` | Nullable                                             |
| `created_at` | `timestamptz` | Not null default now()                               |

Index `(expires_at)` supports cleanup. The raw state is never stored.

### `event_types`

| Column                     | Type            | Constraints                                               |
| -------------------------- | --------------- | --------------------------------------------------------- |
| `id`                       | `uuid`          | Primary key                                               |
| `user_id`                  | `uuid`          | Not null, FK `users(id)` on delete cascade                |
| `slug`                     | `text`          | Not null, unique, lower-case URL pattern, 3-80 characters |
| `title`                    | `text`          | Not null, 1-120 characters                                |
| `description`              | `text`          | Not null default empty string, maximum 2,000              |
| `duration_minutes`         | `smallint`      | 5-240, divisible by 5                                     |
| `buffer_minutes`           | `smallint`      | 0-120, divisible by 5                                     |
| `location_type`            | `location_type` | Not null default `google_meet`                            |
| `time_zone`                | `text`          | Not null, IANA validated by server                        |
| `minimum_notice_minutes`   | `integer`       | 0-43,200                                                  |
| `booking_window_days`      | `smallint`      | 1-365                                                     |
| `max_bookings_per_day`     | `smallint`      | 1-50                                                      |
| `is_active`                | `boolean`       | Not null default false                                    |
| `deleted_at`               | `timestamptz`   | Nullable soft-delete marker                               |
| `created_at`, `updated_at` | `timestamptz`   | Not null                                                  |

Indexes:

```sql
create index event_types_owner_idx on public.event_types (user_id, updated_at desc)
  where deleted_at is null;
create unique index event_types_active_slug_idx on public.event_types (slug)
  where deleted_at is null;
```

The migration chooses either full unique `slug` (preventing reuse) or the partial unique index above (allowing reuse after deletion); initial implementation uses full unique to prevent stale external embed URL takeover.

### `availability_rules`

Each row is an available weekly interval in the owning event type's time zone.

| Column                     | Type          | Constraints                                          |
| -------------------------- | ------------- | ---------------------------------------------------- |
| `id`                       | `uuid`        | Primary key                                          |
| `event_type_id`            | `uuid`        | Not null, FK `event_types(id)` on delete cascade     |
| `weekday`                  | `smallint`    | 0-6, Sunday through Saturday                         |
| `start_time`               | `time`        | Not null, 5-minute boundary                          |
| `end_time`                 | `time`        | Not null, 5-minute boundary, `start_time < end_time` |
| `created_at`, `updated_at` | `timestamptz` | Not null                                             |

Unique index `(event_type_id, weekday, start_time, end_time)`. The server validates that intervals do not overlap by weekday in the replacement operation.

### `availability_exceptions`

| Column                     | Type             | Constraints                                      |
| -------------------------- | ---------------- | ------------------------------------------------ |
| `id`                       | `uuid`           | Primary key                                      |
| `event_type_id`            | `uuid`           | Not null, FK `event_types(id)` on delete cascade |
| `exception_date`           | `date`           | Not null                                         |
| `kind`                     | `exception_kind` | Not null                                         |
| `label`                    | `text`           | Nullable, maximum 120                            |
| `created_at`, `updated_at` | `timestamptz`    | Not null                                         |

Unique `(event_type_id, exception_date)`. `blocked` entries have no interval children. `available` entries replace weekly intervals for that date.

### `availability_exception_intervals`

| Column         | Type   | Constraints                                                  |
| -------------- | ------ | ------------------------------------------------------------ |
| `id`           | `uuid` | Primary key                                                  |
| `exception_id` | `uuid` | Not null, FK `availability_exceptions(id)` on delete cascade |
| `start_time`   | `time` | Not null, 5-minute boundary                                  |
| `end_time`     | `time` | Not null, 5-minute boundary and ordered                      |

The API transaction validates the parent is `available` and all intervals are non-overlapping.

### `booking_questions`

| Column                     | Type            | Constraints                                      |
| -------------------------- | --------------- | ------------------------------------------------ |
| `id`                       | `uuid`          | Primary key                                      |
| `public_id`                | `text`          | Not null, unique random opaque ID                |
| `event_type_id`            | `uuid`          | Not null, FK `event_types(id)` on delete cascade |
| `label`                    | `text`          | Not null, 1-200 plain-text characters            |
| `type`                     | `question_type` | Not null                                         |
| `required`                 | `boolean`       | Not null default false                           |
| `position`                 | `smallint`      | Not null, 0-9                                    |
| `created_at`, `updated_at` | `timestamptz`   | Not null                                         |

Unique `(event_type_id, position)`. A transaction limits an event type to ten questions.

### `bookings`

This table stores the appointment state, guest details, provider references, and concurrency data.

| Column                         | Type             | Constraints                                                                         |
| ------------------------------ | ---------------- | ----------------------------------------------------------------------------------- |
| `id`                           | `uuid`           | Primary key                                                                         |
| `public_id`                    | `text`           | Not null, unique random opaque ID                                                   |
| `event_type_id`                | `uuid`           | Not null, FK `event_types(id)` restrict delete                                      |
| `host_user_id`                 | `uuid`           | Not null, FK `users(id)` restrict delete; denormalized for conflict/ownership index |
| `guest_name`                   | `text`           | Not null, 1-120 characters                                                          |
| `guest_email`                  | `citext`         | Not null, 3-254 characters                                                          |
| `start_at`                     | `timestamptz`    | Not null                                                                            |
| `end_at`                       | `timestamptz`    | Not null, `end_at > start_at`                                                       |
| `buffer_until`                 | `timestamptz`    | Not null, `buffer_until >= end_at`                                                  |
| `reserved_range`               | `tstzrange`      | Generated from `[start_at, buffer_until)`                                           |
| `status`                       | `booking_status` | Not null                                                                            |
| `idempotency_key`              | `uuid`           | Not null                                                                            |
| `request_fingerprint`          | `bytea`          | Not null; SHA-256 normalized request fingerprint                                    |
| `confirmation_secret_hash`     | `bytea`          | Not null; SHA-256 hash of a random 256-bit confirmation secret                      |
| `google_event_id`              | `text`           | Nullable, unique                                                                    |
| `google_conference_request_id` | `text`           | Not null, unique                                                                    |
| `meet_url`                     | `text`           | Nullable, HTTPS URL constrained by application validation                           |
| `provider_operation_attempts`  | `smallint`       | Not null default 0                                                                  |
| `provider_deadline_at`         | `timestamptz`    | Not null; maximum two-minute `calendar_pending` lifetime                            |
| `last_provider_error_code`     | `text`           | Nullable, safe class only                                                           |
| `replaces_booking_id`          | `uuid`           | Nullable self-FK; replacement booking references old booking                        |
| `replaced_by_booking_id`       | `uuid`           | Nullable self-FK; old booking references its replacement                            |
| `cancel_reason`                | `text`           | Nullable, maximum 500                                                               |
| `cancelled_at`                 | `timestamptz`    | Nullable                                                                            |
| `created_at`, `updated_at`     | `timestamptz`    | Not null                                                                            |

Indexes and concurrency constraints:

```sql
create unique index bookings_event_idempotency_idx
  on public.bookings (event_type_id, idempotency_key);

create index bookings_host_start_idx
  on public.bookings (host_user_id, start_at desc);

create index bookings_event_start_idx
  on public.bookings (event_type_id, start_at);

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
```

The exclusion constraint includes the post-meeting buffer. A booking RPC also takes a transaction-scoped advisory lock based on `host_user_id` before daily-cap counting and reservation. This prevents races that an application-only check could miss. Rescheduling writes both self-references atomically after the replacement is confirmed; self-reference checks and the partial unique indexes enforce a one-to-one replacement relationship.

### `booking_answers`

| Column                     | Type          | Constraints                                          |
| -------------------------- | ------------- | ---------------------------------------------------- |
| `id`                       | `uuid`        | Primary key                                          |
| `booking_id`               | `uuid`        | Not null, FK `bookings(id)` on delete cascade        |
| `booking_question_id`      | `uuid`        | Not null, FK `booking_questions(id)` restrict delete |
| `value`                    | `text`        | Not null, maximum 2,000 plain-text characters        |
| `created_at`, `updated_at` | `timestamptz` | Not null                                             |

Unique `(booking_id, booking_question_id)`. API validation ensures the question belonged to the published event type at booking time and required questions have non-empty values.

### `booking_operations`

Records recoverable provider-side cancellation/reschedule operations without overloading final booking states.

| Column                     | Type          | Constraints                                        |
| -------------------------- | ------------- | -------------------------------------------------- |
| `id`                       | `uuid`        | Primary key                                        |
| `booking_id`               | `uuid`        | Not null, FK `bookings(id)` on delete cascade      |
| `kind`                     | `text`        | Check `kind in ('create','cancel','reschedule')`   |
| `status`                   | `text`        | Check `status in ('pending','succeeded','failed')` |
| `idempotency_key`          | `uuid`        | Not null, unique                                   |
| `attempts`                 | `smallint`    | Not null default 0                                 |
| `last_error_code`          | `text`        | Nullable safe class                                |
| `created_at`, `updated_at` | `timestamptz` | Not null                                           |

This table permits a safe retry worker/function to see whether a provider operation was started and prevents duplicate operation attempts.

### `audit_logs`

| Column          | Type          | Constraints                                           |
| --------------- | ------------- | ----------------------------------------------------- |
| `id`            | `uuid`        | Primary key                                           |
| `actor_user_id` | `uuid`        | Nullable, FK `users(id)` on delete set null           |
| `subject_type`  | `text`        | Not null, bounded enum-like check                     |
| `subject_id`    | `uuid`        | Nullable                                              |
| `action`        | `text`        | Not null, maximum 100                                 |
| `request_id`    | `text`        | Nullable, maximum 100                                 |
| `metadata`      | `jsonb`       | Not null default `{}`; allowlisted opaque fields only |
| `created_at`    | `timestamptz` | Not null default now()                                |

Audit metadata must not contain tokens, names, email addresses, answers, or raw provider errors.

## Database Functions And Transactions

### `reserve_booking_slot`

A security-definer or service-role-only RPC called only after function-layer schema/origin/rate validation.

Inputs: verified host/event context derived server-side, computed UTC start/end/buffer, normalized guest details, idempotency key, request fingerprint, and generated conference request ID.

Algorithm:

1. Assert event type is active, undeleted, owned by the expected host, and Calendar connection is usable.
2. Acquire `pg_advisory_xact_lock` using a stable hash of host UUID.
3. Resolve a duplicate idempotency key. Return prior row only if request fingerprint matches; otherwise raise mismatch.
4. Recheck past/notice/horizon/exception rules and count current booked/pending calendar records for the event type's host-local date.
5. Insert `calendar_pending` booking with `provider_deadline_at = now() + interval '2 minutes'`. The range exclusion constraint rejects a collision even if concurrent transactions bypass earlier application checks.
6. Insert answers and a `create` booking operation atomically.
7. Return reservation identifiers needed only by the trusted function.

The trusted function runs Google FreeBusy before this RPC and repeats it immediately after a successful reservation. It cannot hold a database transaction open while making an external network call. If either check reports busy, a separate idempotent transaction marks the reservation failed, removing it from the conflict predicate. Pending create operations make at most three exponential-backoff recovery attempts. At `provider_deadline_at`, a final deterministic Google event lookup happens outside SQL; it finalizes a found event or atomically marks the booking/operation failed and releases the range.

### `finalize_booking_confirmation`

Takes booking UUID, expected `calendar_pending` state, Google event ID, provider-confirmed Meet URL, and operation idempotency data. It updates only the matching pending booking, marks operation succeeded, and is safe to replay. No client can invoke it directly.

## Row-Level Security

RLS is enabled on every application table.

| Table                                                                 | Browser role policy                                                                          |
| --------------------------------------------------------------------- | -------------------------------------------------------------------------------------------- |
| `users`                                                               | Select/update only `id = auth.uid()`; no direct insert except controlled profile trigger/RPC |
| `event_types`                                                         | CRUD only when `user_id = auth.uid()`                                                        |
| `availability_rules`, `availability_exceptions`, intervals, questions | CRUD only through event type ownership relationship                                          |
| `bookings`, answers, operations                                       | Select host-owned booking data only; browser does not directly insert public booking records |
| `calendar_connections`, `oauth_authorization_states`                  | No browser role access to secrets or state; safe status returned through API                 |
| `audit_logs`                                                          | No browser direct access                                                                     |

Public booking reads and booking inserts occur through Netlify Functions with narrowly shaped response DTOs and service-role/RPC calls, not permissive anonymous RLS policies.

## Retention And Deletion

1. Calendar disconnect deletes encrypted credential columns and marks connection disconnected in one transaction.
2. Host account deletion requires recent authentication confirmation.
3. The deletion workflow first handles/cancels future provider events according to the published policy, then deletes connection credentials, event configuration, bookings/answers, and user profile via cascades.
4. `audit_logs.actor_user_id` becomes null while keeping minimal non-identifying operational facts only for the defined retention period.
5. Supabase backups and point-in-time recovery expire under the operator-configured retention policy; production documentation must disclose that delayed backup deletion period.

## Migration And Seed Policy

- Migrations are forward-only, timestamped SQL files reviewed with `supabase db lint` and applied through Supabase CLI/CI.
- Development seeds, if added, contain only synthetic users and no OAuth credentials, real emails, Meet URLs, or production-like secrets.
- There is no seed mechanism for Calendar refresh tokens.
