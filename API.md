# Meetflow API Contract

## Conventions

- Base URL: the application's origin, with all endpoints under `/api` unless stated otherwise.
- Request and response contracts are implemented as shared Zod schemas in Phase 2. This document is the source-level contract until then.
- JSON requests use `Content-Type: application/json; charset=utf-8` and reject unknown fields unless a schema explicitly permits them.
- Authenticated endpoints require a valid Supabase host session. State-changing endpoints additionally require same-origin/CSRF validation.
- Public endpoints do not accept a host session as proof of authorization and return only public data.
- All IDs are UUIDs internally. Public routes return a URL-safe slug or opaque public ID instead of private IDs where possible.
- Timestamps are RFC 3339 UTC instants. Time zones are valid IANA values.
- Paginated endpoints use bounded `limit` (default 25, maximum 100) and opaque `cursor` values.

## Error Envelope

All errors use this safe envelope.

```json
{
  "error": {
    "code": "SLOT_CONFLICT",
    "message": "This time is no longer available.",
    "requestId": "opaque-correlation-id"
  }
}
```

| HTTP | Code                       | Meaning                                                                                              |
| ---- | -------------------------- | ---------------------------------------------------------------------------------------------------- |
| 400  | `INVALID_INPUT`            | Schema, range, or content validation failed                                                          |
| 401  | `UNAUTHORIZED`             | No valid host session                                                                                |
| 403  | `FORBIDDEN`                | Valid session without ownership or CSRF/origin approval                                              |
| 404  | `NOT_FOUND`                | Private record not found or not owned; public inactive/nonexistent resource not disclosed distinctly |
| 409  | `SLOT_CONFLICT`            | A slot conflicts or has expired                                                                      |
| 409  | `IDEMPOTENCY_MISMATCH`     | Idempotency key was reused with different request content                                            |
| 410  | `SLOT_EXPIRED`             | Chosen time is now past/outside scheduling rules                                                     |
| 422  | `CALENDAR_REAUTH_REQUIRED` | Host must reconnect Calendar before booking can continue                                             |
| 429  | `RATE_LIMITED`             | Caller exceeded configured limit                                                                     |
| 502  | `CALENDAR_UNAVAILABLE`     | Google Calendar provider action could not safely complete                                            |
| 503  | `SERVICE_UNAVAILABLE`      | Dependency or service is temporarily unavailable                                                     |

Provider and database details are logged only in redacted server logs; they are never returned in this envelope.

## Common Schemas

### `EventTypePublic`

```json
{
  "slug": "intro-call-alex",
  "hostName": "Alex Chen",
  "title": "Introductory call",
  "description": "A short discussion about your project.",
  "durationMinutes": 30,
  "locationType": "google_meet",
  "timeZone": "Asia/Kolkata",
  "questions": [
    {
      "publicId": "question_opaque_id",
      "label": "What would you like to discuss?",
      "required": false,
      "type": "text"
    }
  ]
}
```

### `Slot`

```json
{
  "startAt": "2027-03-16T05:30:00.000Z",
  "endAt": "2027-03-16T06:00:00.000Z"
}
```

### `EventTypeInput`

```json
{
  "title": "Introductory call",
  "description": "Optional plain-text description",
  "slug": "intro-call-alex",
  "durationMinutes": 30,
  "bufferMinutes": 10,
  "locationType": "google_meet",
  "timeZone": "Asia/Kolkata",
  "minimumNoticeMinutes": 60,
  "bookingWindowDays": 60,
  "maxBookingsPerDay": 5,
  "isActive": false,
  "questions": [
    {
      "label": "What would you like to discuss?",
      "type": "text",
      "required": false,
      "position": 0
    }
  ]
}
```

Validation: title 1-120 characters; description maximum 2,000; slug 3-80 lower-case alphanumeric/hyphen and unique; duration 5-240 and multiple of 5; buffer 0-120 and multiple of 5; IANA zone valid; notice 0-43,200; booking window 1-365; daily maximum 1-50; questions maximum 10 with labels maximum 200; no unsupported location type.

## Health And Session

### `GET /api/health`

Authentication: none. Rate limit: 60 requests/minute/IP.

Response `200`:

```json
{
  "status": "ok",
  "version": "deployment-version",
  "time": "2027-03-16T05:00:00.000Z"
}
```

This endpoint does not expose secrets, database connection strings, token state, or detailed provider connectivity.

### `GET /api/me`

Authentication: host session required.

Response `200`:

```json
{
  "user": {
    "id": "host-private-uuid",
    "displayName": "Alex Chen",
    "email": "alex@example.com",
    "timeZone": "Asia/Kolkata"
  },
  "calendarConnection": {
    "status": "connected",
    "calendarLabel": "Primary calendar"
  }
}
```

The calendar connection response never contains calendar IDs or credentials.

### `POST /api/auth/logout`

Authentication: host session required. CSRF/origin check: required.

Request: no body. Response `204`: clears Supabase session through supported server/session integration. It is safe to call when a session expires; an expired session returns `204` or a safe `401` according to the final helper behavior.

### `GET /api/auth/callback`

Authentication: no existing session required; accepts only the Supabase authorization-code return. Rate limit: 20 requests/minute/IP.

Query: `code` and provider state supplied by the approved Supabase flow. The function exchanges the code using the server cookie adapter, writes secure HTTP-only SameSite session cookies, and redirects to fixed dashboard or sign-in error routes. It does not return session tokens, honor a caller-controlled return URL, or persist a session in browser storage.

## Event Types And Availability

### `GET /api/event-types`

Authentication: host session required.

Query: `limit`, `cursor`, optional `include=inactive`.

Response `200`: paginated list of the caller's own event type summaries. It includes private IDs only because the caller owns them.

### `POST /api/event-types`

Authentication: host session and CSRF/origin check required.

Request: `EventTypeInput`.

Response `201`: newly created host-owned event type. New Google Meet event types default to inactive until a valid Calendar connection exists.

### `PATCH /api/event-types/:id`

Authentication: host session and CSRF/origin check required. Ownership: required.

Request: strict partial `EventTypeInput`; immutable fields are not accepted unless specifically documented. Activating a Google Meet type requires a connected, usable Calendar authorization.

Response `200`: updated event type.

### `DELETE /api/event-types/:id`

Authentication: host session and CSRF/origin check required. Ownership: required.

Request: no body.

Response `204`: soft-deactivates then deletes configuration only when there are no future confirmed/pending bookings, or returns `409` with a safe instruction to cancel future bookings first. It never deletes Google events implicitly.

### `POST /api/event-types/:id/duplicate`

Authentication: host session and CSRF/origin check required. Ownership: required.

Request:

```json
{ "slug": "intro-call-copy" }
```

Response `201`: duplicated event and availability/questions, created inactive. Exceptions are copied only when they are future dates; no bookings or calendar connection data are copied.

### `GET /api/event-types/:id/availability`

Authentication: host session required. Ownership: required.

Response `200`:

```json
{
  "rules": [{ "weekday": 1, "startTime": "09:00", "endTime": "17:00" }],
  "exceptions": [
    { "date": "2027-03-20", "kind": "blocked", "label": "Holiday" }
  ]
}
```

### `PUT /api/event-types/:id/availability`

Authentication: host session and CSRF/origin check required. Ownership: required.

Request:

```json
{
  "rules": [{ "weekday": 1, "startTime": "09:00", "endTime": "17:00" }],
  "exceptions": [
    {
      "date": "2027-03-20",
      "kind": "blocked",
      "label": "Holiday",
      "intervals": []
    }
  ]
}
```

Validation: weekday 0-6, 5-minute `HH:mm` boundaries, intervals cannot overlap or have zero/negative length; 0-365 exceptions per event type; exceptions are valid ISO dates; `blocked` cannot include intervals; `available` replaces normal availability for that date.

Response `200`: normalized rules and exceptions.

## Public Event And Availability

### `GET /api/event-types/:slug/public`

Authentication: none. Rate limit: 120 requests/minute/IP.

Response `200`: `EventTypePublic` only for an active event type whose calendar connection is usable. Inactive, nonexistent, or unavailable resources return the same `404 NOT_FOUND` response.

### `GET /api/availability/:slug`

Authentication: none. Rate limit: 60 requests/minute/IP and event slug.

Query:

```text
from=2027-03-16&to=2027-03-22&timeZone=America/New_York
```

Validation: requested range is 1-14 calendar days, falls inside current bookable horizon, and `timeZone` is a valid IANA zone. The server may clamp visible ranges but does not return dates outside the event window.

Response `200`:

```json
{
  "event": {
    "slug": "intro-call-alex",
    "hostTimeZone": "Asia/Kolkata",
    "displayTimeZone": "America/New_York",
    "durationMinutes": 30
  },
  "slots": [
    {
      "startAt": "2027-03-16T05:30:00.000Z",
      "endAt": "2027-03-16T06:00:00.000Z"
    }
  ]
}
```

The response does not identify conflicts, other bookings, calendar IDs, or busy event information.

## Booking

### `POST /api/bookings`

Authentication: none. Rate limit: dual IP/event and hashed-email/event limits; stricter on repeated failures. Origin must be the app origin or an allowlisted embed origin. Credentialed cross-origin requests are rejected.

Required headers:

```text
Idempotency-Key: UUID v4
```

Request:

```json
{
  "eventSlug": "intro-call-alex",
  "startAt": "2027-03-16T05:30:00.000Z",
  "guestName": "Sam Lee",
  "guestEmail": "sam@example.com",
  "answers": [
    {
      "questionPublicId": "question_opaque_id",
      "value": "I would like to discuss an implementation project."
    }
  ],
  "website": ""
}
```

Validation: public slug format; startAt is a UTC instant; name 1-120 characters; email normalized and maximum 254 characters; answer public IDs must belong to the published event; answer text maximum 2,000 each and 8,000 total; hidden honeypot `website` must be empty. The server computes the end time and ignores any client-supplied end/buffer values.

Response `201` on final success:

```json
{
  "booking": {
    "publicId": "booking_opaque_id",
    "status": "confirmed",
    "startAt": "2027-03-16T05:30:00.000Z",
    "endAt": "2027-03-16T06:00:00.000Z",
    "hostTimeZone": "Asia/Kolkata",
    "meetUrl": "https://meet.google.com/actual-provider-link",
    "confirmationSecret": "base64url-encoded-256-bit-secret-returned-once"
  },
  "cacheControl": "no-store"
}
```

Response `202` when provider outcome is safely pending:

```json
{
  "booking": {
    "publicId": "booking_opaque_id",
    "status": "calendar_pending",
    "confirmationSecret": "base64url-encoded-256-bit-secret-returned-once"
  },
  "retryAfterSeconds": 5
}
```

The server creates `provider_deadline_at` two minutes after reservation and permits no more than three recovery attempts with exponential backoff. Every retry first checks the deterministic Google event ID. A final lookup at the deadline either finalizes an existing event or transitions the booking to `failed` and releases its range. The same idempotency key with the same normalized request returns the original non-secret result; the confirmation secret is emitted exactly once. Reuse with changed payload returns `409 IDEMPOTENCY_MISMATCH`. A client cannot turn a pending record into a confirmed response without server verification.

### `GET /api/bookings/confirmation/:publicId`

Authentication: none. Rate limit: 30 requests/minute/IP.

Required header:

```text
X-Booking-Confirmation: base64url-encoded-256-bit-secret
```

The secret must match the constant-time comparison of the stored SHA-256 `confirmation_secret_hash`. It is not accepted in a path, query parameter, cookie, or request body.

Response `200`: narrow confirmation data for the booking's opaque random public ID. It includes guest-safe date/time/time zone and Meet URL only if confirmed. It does not include answer text, host email, internal IDs, provider event ID, or other attendees.

Required response headers:

```text
Cache-Control: no-store, private
Referrer-Policy: no-referrer
```

## Host Bookings

### `GET /api/bookings`

Authentication: host session required.

Query: `status=upcoming|past|all`, `eventTypeId`, `limit`, `cursor`.

Response `200`: caller-owned bookings with guest data necessary for hosting, event summary, status, UTC timing, and provider operation state. The selected event filter is ownership-checked.

### `POST /api/bookings/:id/cancel`

Authentication: host session and CSRF/origin check required. Ownership: required.

Request:

```json
{ "reason": "Optional plain-text cancellation note" }
```

Validation: future confirmed booking only; reason maximum 500 plain-text characters.

Response `200`:

```json
{ "booking": { "id": "host-private-uuid", "status": "cancelled" } }
```

If Google cancellation cannot be confirmed, return `202` operation-pending state with a generic retry message. The dashboard must not label it fully cancelled until state is reconciled.

### `POST /api/bookings/:id/reschedule`

Authentication: host session and CSRF/origin check required. Ownership: required.

Request:

```json
{
  "startAt": "2027-03-17T05:30:00.000Z",
  "notifyGuest": true
}
```

Validation: future confirmed booking; new slot passes the same rules and conflict checks as a new booking; `notifyGuest` is boolean. The server does not take a client-provided event ID or Meet URL.

Response `200`: new booking timing, confirmed provider state, and replacement Meet URL. `202` is possible only for a safe recoverable provider state. The old booking remains intact until replacement confirmation succeeds.

## Google Calendar Connection

### `GET /api/google-calendar/connect`

Authentication: host session required. Rate limit: 10 requests/hour/user and IP.

Response: `302` to Google's OAuth authorization endpoint. No JSON response contains a client secret or state value. State is random, opaque, single-use, short-lived, and stored hashed.

### `GET /api/google-calendar/callback`

Authentication: browser session may be absent after provider redirect; the stored OAuth state identifies the original authenticated host. Rate limit: 20 requests/hour/IP.

Query accepted only from Google callback: `code`, `state`, optional `error`. The function validates state before provider exchange. It redirects only to a fixed local dashboard URL with a generic result indicator, never a supplied redirect URL.

### `POST /api/google-calendar/disconnect`

Authentication: host session and CSRF/origin check required.

Request: no body.

Response `204`: deletes encrypted credentials, marks the connection disconnected, and deactivates Google Meet event types or blocks their booking availability. Google Meet events use the host's `primary` calendar in this release. Disconnect does not silently delete already-created Calendar events.

## Embed Asset

### `GET /embed.js`

Authentication: none. Cacheable static response.

The script reads `data-event` and optional `data-theme`, validates them as presentation values, and creates a public booking iframe. It has no API key, session, Calendar secret, or privileged API behavior. It uses only allowlisted `postMessage` events and target origins.

## Endpoint Test Matrix

| Endpoint group | Required automated coverage                                                                                                                |
| -------------- | ------------------------------------------------------------------------------------------------------------------------------------------ |
| Session/auth   | Missing/expired session, logout, cross-origin mutation rejection                                                                           |
| Event types    | Zod invalid cases, host ownership, inactive public hiding, duplication slug collision                                                      |
| Availability   | Notice, buffer, exception, daily cap, DST, private busy slot suppression                                                                   |
| Bookings       | Invalid payload, inactive/past slot, idempotent replay, mismatch replay, parallel conflict, rate limit                                     |
| Calendar       | Denied consent, invalid state, revoked token, FreeBusy failure, insert failure, deterministic retry, cancellation/reschedule mock behavior |
| Embeds         | Allowed/disallowed origin, public iframe behavior, dashboard frame denial                                                                  |
