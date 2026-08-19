# Meetflow Architecture

## System Overview

Meetflow uses a Vite single-page application for interactive views, Netlify Functions for trusted server operations, Supabase PostgreSQL for persistent data, Supabase Auth for host identity sessions, Google OAuth plus Google Calendar API for calendar operations, and Upstash Redis for distributed rate limiting. The application is designed for Netlify's ephemeral function runtime and never relies on process memory, a local database, or local files for durable state.

```text
Browser
  |-- public booking and embed --> Netlify CDN / Vite SPA
  |-- dashboard ---------------> Netlify CDN / Vite SPA
  |-- /api/* ------------------> Netlify Function router
                                      |-- Supabase Auth session verification
                                      |-- Supabase PostgreSQL / RPC transaction
                                      |-- Upstash Redis rate limiting
                                      |-- Google OAuth and Calendar API
                                      `-- Optional Resend email API
```

## Repository Layout

The following structure is planned for Phase 2. Directories are not application scaffolding yet.

```text
meetflow-scheduler/
  docs/                         # Optional supporting diagrams/checklists
  netlify/functions/            # Fetch-style TypeScript handlers
  src/
    app/                        # Router, layouts, application providers
    components/                 # Reusable accessible UI components
    features/                   # Dashboard, booking, auth feature modules
    lib/                        # Browser-safe API and formatting utilities
    styles/                     # Tailwind entry and local design tokens
  shared/
    schemas/                    # Zod request/response schemas
    scheduling/                 # Pure slot/time-zone domain functions
    types/                      # Shared TypeScript domain types
  supabase/migrations/          # Versioned PostgreSQL SQL migrations
  tests/
    unit/                       # Vitest scheduling and domain tests
    api/                        # Netlify handler tests with provider mocks
    e2e/                        # Playwright workflows with mock auth/API
  examples/host-site/           # Static cross-origin embed demonstration
  public/                       # Static assets and generated embed script
  API.md
  ARCHITECTURE.md
  DATABASE.md
  DEPLOYMENT.md
  PRODUCT_SPEC.md
  SECURITY.md
```

## Stack Decisions

| Concern                | Choice                                                             | Reason                                                                                                        |
| ---------------------- | ------------------------------------------------------------------ | ------------------------------------------------------------------------------------------------------------- |
| User interface         | React 19, TypeScript, Vite, React Router, Tailwind CSS             | Fast static deployment, strict typing, accessible component development, responsive styling                   |
| Server                 | Netlify Functions, TypeScript fetch handlers                       | Runs server-only OAuth, encryption, validation, Calendar calls, and authorization close to Netlify deployment |
| Database               | Supabase PostgreSQL                                                | Durable relational data, migrations, row-level security, transactional SQL, and range exclusion constraints   |
| Host identity          | Supabase Auth Google provider                                      | Mature OIDC authorization-code plus PKCE flow and browser sessions stored in secure HTTP-only cookies         |
| Calendar authorization | Separate Google OAuth web-server flow                              | Keeps identity consent separate from sensitive Calendar access and preserves server-only client secret use    |
| Calendar operations    | Google Calendar API v3 through official `googleapis` Node client   | Supports FreeBusy, insert/update/delete events, attendees, and Meet `conferenceData`                          |
| Token protection       | AES-256-GCM using Web Crypto/Node crypto with environment-held key | Encrypts refresh tokens at rest beyond database access controls                                               |
| Runtime validation     | Zod                                                                | Shared bounded request/response contracts and safe parse errors                                               |
| Time zones             | Luxon plus IANA zone data                                          | Explicit UTC/local conversion and DST-aware date-time operations                                              |
| Rate limits            | Upstash Redis REST                                                 | Distributed limits compatible with stateless serverless functions                                             |
| Email                  | Resend, optional                                                   | Transactional confirmation/cancellation messages without an SMTP server                                       |
| Test tools             | Vitest and Playwright                                              | Fast deterministic domain/API coverage plus browser workflow coverage                                         |

## Identity And Calendar Authorization

### Host identity sign-in

1. The browser begins the Supabase Auth Google provider sign-in with `openid email profile` only and a fixed server callback URL.
2. Supabase performs authorization-code flow with PKCE, state, and nonce protections.
3. Supabase redirects to `GET /api/auth/callback`, a Netlify Function rather than the SPA.
4. The callback exchanges the authorization code through Supabase's supported server cookie adapter and writes secure, HTTP-only, SameSite session cookies. The browser never persists the Supabase session in localStorage.
5. API functions read and validate the Supabase session from those cookies on every protected request and use the verified `sub` as the host identifier.

The frontend never contains a Google client secret. Calendar scopes are not included here.

### Calendar connection

1. An already authenticated host starts `GET /api/google-calendar/connect`.
2. The function creates a cryptographically random state value, stores only its hash with user ID, intended action, and short expiry, then redirects to Google OAuth.
3. The request asks only for `https://www.googleapis.com/auth/calendar.events` and `https://www.googleapis.com/auth/calendar.events.freebusy`, with offline access and explicit consent where needed to obtain or replace a refresh token.
4. Google returns to the exact function callback URI. The function validates state, expiry, one-time use, redirect binding, and authorization response before exchanging the code server-side.
5. The function encrypts the refresh token using AES-256-GCM with a key from `TOKEN_ENCRYPTION_KEY`, stores the ciphertext/IV/authentication tag and non-sensitive connection metadata, then redirects to a fixed dashboard route.
6. The connection uses the host's Google `primary` calendar. Calendar selection is intentionally deferred because listing calendars needs an additional scope not required for the initial product.

Google consent denial retains no new credential and returns a safe dashboard error. `invalid_grant`, revoked refresh tokens, and scope loss mark the connection `reauthorization_required`, block new Google Meet bookings, and prompt the host to reconnect.

### Session and token boundaries

- Supabase session data is never used as a Calendar credential.
- Calendar access/refresh tokens are never returned by API responses, browser code, logs, database views exposed to clients, or URL query parameters.
- Access tokens are short-lived and fetched or refreshed only inside trusted functions. Refresh tokens are encrypted at rest and deleted when disconnected or when the user deletes their data.
- The identity provider's email/name/avatar are limited to the fields needed for a host profile. Guest email is retained only with its booking record and operational delivery requirements.

## Scheduling Architecture

### Source of availability

Availability is the intersection of:

1. Event type weekly availability and date exceptions in the event's host IANA zone.
2. Event-level rules: active state, duration, buffer, notice, future horizon, and daily cap.
3. Internal reserved/confirmed bookings for that host, including the post-booking buffer.
4. Google Calendar `freeBusy.query` busy intervals for the host's `primary` calendar.

The server does not return private Google event titles, IDs, attendees, descriptions, or busy interval sources. It only removes colliding candidate slots.

### Slot generation

1. Validate the public event slug and requested date/range.
2. Resolve availability rules and exception override for each requested host-local date.
3. Convert valid local interval boundaries to UTC instants with Luxon. Skip nonexistent local time boundaries; resolve ambiguous boundaries deterministically and test them.
4. Generate five-minute-aligned start candidates where duration fits within an interval.
5. Remove candidates violating notice/horizon/past status/daily cap.
6. Retrieve only the necessary internal booking ranges and one bounded FreeBusy range.
7. Remove candidates overlapping internal ranges or Google busy ranges after applying duration and buffer semantics.
8. Return UTC instants and display metadata; the public page formats them in its selected zone.

The API caps requested ranges to prevent expensive unbounded generation. Caching, if later used, is short-lived and cannot replace the final booking check.

### Booking transaction and recovery

1. Validate request schema, origin, rate limit, honeypot, idempotency key, event public status, and slot boundaries.
2. Recalculate eligibility from trusted state, then query Google FreeBusy; do not accept a client availability claim or calendar availability cache.
3. Call a short Postgres RPC transaction that obtains a per-host advisory lock, repeats internal rule/daily-cap checks, and inserts a `calendar_pending` reservation. A `tstzrange` exclusion constraint rejects an internal overlap including buffer. The idempotency key is unique per event type.
4. Immediately query Google FreeBusy again for the reserved slot. If busy, mark the reservation `failed` in a separate idempotent transaction and return `SLOT_CONFLICT` without calendar details.
5. Create a Google Calendar event on the host's `primary` calendar with RFC 3339 start/end, `conferenceDataVersion=1`, attendee details, and a unique conference `requestId` derived from the booking's immutable UUID. Use an idempotent Calendar event ID conforming to Google's allowed base32hex set where practical.
6. Save Google event ID, Meet URL from returned conference entry points, and `confirmed` status only after Google returns a successful event with a Meet URL.
7. On ambiguous network/provider response, retain `calendar_pending` only until `provider_deadline_at` (two minutes after reservation). Make at most three bounded recovery attempts with exponential backoff; each attempt first looks up the deterministic provider event ID before considering another create. The client receives a retry-safe pending response, not success.
8. At the deadline, make one final deterministic Google event lookup outside a database transaction. If the event exists, finalize it; otherwise mark the booking `failed`, mark its operation failed, and release availability by excluding failed records from the conflict constraint predicate. A confirmed provider failure can transition to `failed` sooner and return `CALENDAR_UNAVAILABLE` or `CALENDAR_REAUTH_REQUIRED`.

The exact stored procedure and retry state machine will be implemented and tested in Phases 4 and 5. If Google event insertion succeeds but database confirmation cannot be committed, a reconciliation task or on-demand recovery locates the deterministic Google event and completes the booking record; it never blindly inserts a second event.

The confirmation view is a bearer-secret recovery channel, not a public booking lookup. `POST /api/bookings` returns a newly generated 256-bit confirmation secret exactly once over TLS. The public page holds it in memory or a URL fragment and clears the fragment after reading it. `GET /api/bookings/confirmation/:publicId` requires the secret in `X-Booking-Confirmation`, compares only its hash in constant time, and returns `Cache-Control: no-store, private` and `Referrer-Policy: no-referrer`.

### Cancellation and rescheduling

- A host can act only on their future booking.
- Cancellation marks a row as operation-pending, calls `events.delete` with guest updates configured, and finalizes `cancelled` after confirmation. Failures leave a retryable operation state and do not claim the provider event was cancelled.
- Rescheduling first reserves and creates the replacement using the same safety path. Only after it succeeds does the application update or delete the old Google event and mark the old booking cancelled/rescheduled. This avoids deleting a confirmed meeting before a replacement exists.
- Guest-facing changes are intentionally host initiated in the initial release.

## Netlify Function Design

Functions use individual configured paths or a small router and conform to Netlify's Request/Response API. Common middleware provides correlation IDs, safe structured logs, error conversion, body-size limits, CORS/origin checks, rate limiting, and authentication.

| Function concern                  | Trust boundary                                                                                                        |
| --------------------------------- | --------------------------------------------------------------------------------------------------------------------- |
| Public event/availability/booking | Accepts unauthenticated input; validates all data, limits requests, never uses service role client data in a response |
| Dashboard API                     | Requires verified session plus explicit record ownership check                                                        |
| OAuth initiate/callback           | Requires authenticated host for initiation; validates one-time state for callback                                     |
| Google API adapter                | Server only; reads encrypted credentials, never exposes raw provider responses                                        |
| Health endpoint                   | Public minimal liveness/configuration status; no database secrets or provider detail                                  |
| Embed script                      | Public static asset; creates public iframe only                                                                       |

## Frontend Design

### Routes

| Route                                    | Audience | Purpose                                                                                   |
| ---------------------------------------- | -------- | ----------------------------------------------------------------------------------------- |
| `/`                                      | Public   | Product landing/sign-in entry                                                             |
| `/api/auth/callback`                     | Host     | Server-side Supabase identity callback that writes HTTP-only cookies and redirects safely |
| `/dashboard`                             | Host     | Event type overview and bookings summary                                                  |
| `/dashboard/event-types/new`             | Host     | Create event type                                                                         |
| `/dashboard/event-types/:id`             | Host     | Edit event type and availability                                                          |
| `/dashboard/bookings`                    | Host     | Upcoming/past bookings and actions                                                        |
| `/dashboard/settings/calendar`           | Host     | Calendar connection management                                                            |
| `/book/:slug`                            | Public   | Public booking flow, permitted in iframe                                                  |
| `/book/:slug/confirmed/:bookingPublicId` | Public   | Narrow confirmation view after confirmation-secret validation                            |

Client-side guards improve navigation but are not an authorization layer. Every sensitive server operation independently checks the session and ownership.

### State management

- Server state is fetched through a typed API client and invalidated after mutations.
- Forms retain only in-progress UI state. Local storage is not a primary database and is not used for sessions, booking data, Calendar tokens, or secrets.
- The booking idempotency key remains in component memory through a single submission; a reload produces a safely unique new client attempt unless an explicit recovery token is designed.
- Loading skeletons, inline validation, accessible toast/status regions, and confirmation dialogs are shared components.

## Observability

- Each request receives or creates a correlation ID returned in response headers and logs.
- Structured logs include operation name, correlation ID, safe user/booking opaque IDs when authorized, status code, duration, and provider error class.
- Logs exclude authorization headers, cookies, OAuth codes, tokens, names, email addresses, answer values, database credentials, and full third-party responses.
- Audit events record high-value host actions such as connection/revocation, event type deletion, booking lifecycle changes, and security-sensitive failures.
- Production alerting is configured in Netlify/Supabase/Upstash dashboards outside application code.

## Reliability Boundaries

- Netlify Functions are stateless and may retry. All mutation paths have database or provider idempotency controls.
- Supabase is the authoritative transactional source for application state. Google Calendar is the provider source for event creation state after a booking is confirmed.
- Failure to reach Google Calendar blocks final confirmation rather than presenting a fake meeting.
- Email is best effort after confirmation. An email failure is recorded but does not invalidate an already-created Google event.
- A future scheduled reconciliation function may be added only with a documented Netlify Scheduled Function or external queue design; it is not required for initial launch.
