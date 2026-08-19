# Meetflow Product Specification

## Purpose

Meetflow is a scheduling SaaS for hosts who need to publish availability, accept appointments, and automatically create Google Meet meetings. It is a new standalone application within this repository. This document describes the production product to be implemented; it does not represent completed functionality.

## Product Goals

- Let a host sign in with their Google identity without granting calendar permissions during sign-in.
- Let a host explicitly connect Google Calendar when they want Google Meet scheduling.
- Let a host publish active event types with controlled availability and a shareable public URL.
- Let a guest select a valid time, submit the requested details, and receive a confirmed meeting only after Google Calendar creates it.
- Prevent double bookings, protect host calendar privacy, and work correctly across IANA time zones and DST changes.
- Provide responsive, accessible dashboard and public booking experiences.

## Non-Goals

- Team scheduling, payments, group polls, round robin assignment, calendar sync webhooks, and recurring guest bookings are outside the first release.
- The application does not read, display, or copy host calendar event details.
- The application does not send email unless the optional Resend provider is configured.
- Scheduled reminder jobs are deferred. Netlify Functions are not used for persistent background processes.

## Personas

### Host

An authenticated individual who owns event types, configures availability, and authorizes their own Google Calendar. A host can only see and mutate their own private records.

### Guest

An unauthenticated visitor who views a public event type, chooses an available slot, and provides their booking details. A guest cannot access host dashboard data or unrelated bookings.

### Operator

The deployer who configures Supabase, Google Cloud, Netlify, rate limits, and optionally Resend. Operators do not receive an in-product administrative panel in the first release.

## Host User Journey

1. The host selects **Continue with Google**.
2. Google identity authentication completes through Supabase Auth with only `openid email profile` identity scopes.
3. The host lands on the protected dashboard and chooses a time zone.
4. The host separately selects **Connect Google Calendar** and approves the calendar-specific consent request. Meetings are created in the host's Google `primary` calendar in the first release.
5. The host creates an event type with title, description, duration, buffer, meeting location, availability, exceptions, notice, future window, daily booking limit, and optional questions.
6. The host activates the event type, previews it, and copies its public booking URL or embed code.
7. The host views bookings, then safely cancels or reschedules eligible future bookings. Corresponding Google events are updated or cancelled.
8. The host can reconnect or revoke the Calendar connection. A disconnected host cannot accept new Google Meet bookings.

## Guest User Journey

1. The guest opens `/book/:slug` directly, in an iframe, or through the JavaScript embed.
2. The guest sees only the host display name, event presentation data, duration, meeting type, and selectable time zone.
3. The guest selects a date and receives server-generated candidate slots.
4. The guest selects a slot and enters a bounded name, email address, and configured booking-question answers.
5. The guest reviews the selected time in their chosen time zone and confirms once using an idempotency key.
6. The server revalidates the slot and creates the Google Calendar event and Google Meet conference.
7. Only after successful provider creation does the guest see confirmation with the time, time zone, and actual Google Meet URL.
8. If confirmation mail is configured, the guest receives it. Google Calendar guest invitations are sent by Google as configured for event creation.

## Event Type Requirements

Each event type has the following fields.

| Field                | Required | Rules                                                                  |
| -------------------- | -------- | ---------------------------------------------------------------------- |
| Title                | Yes      | 1-120 visible characters                                               |
| Description          | No       | Plain text or safely rendered limited markup, maximum 2,000 characters |
| Public slug          | Yes      | Globally unique lower-case URL slug; never exposes UUIDs               |
| Duration             | Yes      | 5-240 minutes in 5-minute increments                                   |
| Buffer               | Yes      | 0-120 minutes in 5-minute increments; applies after a booking          |
| Location             | Yes      | `google_meet` in the first release                                     |
| Host time zone       | Yes      | Valid IANA time zone; copied from host default on creation             |
| Minimum notice       | Yes      | 0 minutes to 30 days                                                   |
| Booking window       | Yes      | 1-365 days into the future                                             |
| Maximum bookings/day | Yes      | 1-50 confirmed or pending-calendar bookings in host local date         |
| Active state         | Yes      | Inactive types cannot expose slots or accept bookings                  |
| Custom questions     | No       | At most 10 questions; each label limited to 200 characters             |

## Availability Requirements

- Hosts create one or more weekly intervals for each weekday in the event type time zone.
- Intervals cannot overlap on the same weekday; an interval must start before it ends.
- Date-specific exceptions either replace normal intervals for a date or block the entire date.
- Holidays are represented as named, blocked date exceptions; no third-party holiday data is assumed.
- Slot candidates fit fully within an interval and are aligned to five-minute boundaries.
- A slot is unavailable if it is in the past, violates minimum notice/future window, exceeds the daily limit, conflicts with an internal booking including buffer, or overlaps Google Calendar FreeBusy.
- The server performs all availability decisions. Browser-calculated slots are informational only and cannot be booked without server revalidation.
- All instants are persisted in UTC. Local input and display use the event type IANA zone or the guest-selected display zone.
- Ambiguous or nonexistent local DST times are not silently guessed. Input conversion uses the platform zone library's explicit validation behavior and only emits valid UTC instants.

## Booking Lifecycle

| Status               | Meaning                                                                             | Guest success page |
| -------------------- | ----------------------------------------------------------------------------------- | ------------------ |
| `calendar_pending`   | Internal reservation exists while provider creation or bounded recovery is in progress before its provider deadline | No                 |
| `confirmed`          | Google event and Meet link exist, booking is final                                  | Yes                |
| `cancelled`          | Host cancelled booking and Google event cancellation was attempted or recorded      | No                 |
| `reschedule_pending` | A replacement is being created before the old confirmed event is changed            | No                 |
| `failed`             | Provider action failed and no confirmed meeting exists                              | No                 |

`calendar_pending` lasts no more than two minutes. The server makes at most three bounded, idempotent recovery attempts with exponential backoff and first looks up the deterministic Google event ID before any replacement create. At the deadline, a final deterministic event lookup confirms an existing event or transitions the booking to `failed`, releases its reserved range, and records the failed operation. It never fabricates a Meet URL.

The public confirmation endpoint requires an independent 256-bit confirmation secret. The secret is returned only to the booking browser over TLS, stored only as a hash, and is never placed in a query string, log, or database response. The browser sends it in a request header and receives a `Cache-Control: no-store` response with a no-referrer policy.

## Dashboard Requirements

- Event type list supports create, edit, duplicate, activate, deactivate, and delete with confirmation.
- Event editor contains the event fields, weekly availability, exceptions/holidays, booking rules, and custom questions.
- Booking list supports upcoming/past filters and secure cancellation/reschedule controls.
- Dashboard displays calendar connection status, reconnect/revoke actions, public URL, responsive iframe code, script code, and public preview.
- Each asynchronous view includes loading, empty, success, and error states. Destructive actions require confirmation.
- The dashboard does not display fake metrics or provider status it cannot verify.

## Public Booking Requirements

- The booking page is responsive and keyboard-operable at desktop, tablet, and mobile widths.
- It displays host name, title, description, duration, location type, and selected display time zone.
- It supports a review step before confirmation.
- It uses explicit form labels, inline validation, visible focus indicators, and live status messages.
- It does not reveal host email, internal identifiers, calendar names unless deliberately selected for public display, private events, or FreeBusy details.

## Embed Requirements

### Iframe

```html
<iframe
  src="https://YOUR_DOMAIN.com/book/HOST_OR_EVENT_SLUG"
  width="100%"
  height="700"
  frameborder="0"
  title="Schedule a meeting"
>
</iframe>
```

### Script

```html
<script
  src="https://YOUR_DOMAIN.com/embed.js"
  data-event="HOST_OR_EVENT_SLUG"
  data-theme="light"
></script>
```

- Both integrations render a public booking route only; they cannot authenticate the host or call private APIs.
- The script creates a responsive iframe and can optionally open it in an accessible modal.
- `light` is required; `dark` is supported if it can use the same contrast and accessibility standard.
- Public API CORS is restricted to configured allowed embed origins. Dashboard and authenticated APIs are never wildcard CORS endpoints.
- Dashboard routes are denied framing. Public booking routes are frameable only as documented.

## Quality Bar

- Semantic HTML, labels, keyboard support, focus visibility, error explanations, and color contrast meet WCAG 2.1 AA intent.
- UI uses an original neutral SaaS visual system with deliberate typography, spacing, and information hierarchy. It must not copy Calendly branding or assets.
- Empty, loading, error, confirmation, and reconnection states are real product states, not placeholders.
- Google OAuth and Calendar behavior is only labelled complete once live credentials have been manually tested; automated tests use mocks.

## Acceptance Criteria

- An unauthorized caller cannot read or mutate another host's event types, availability, calendar credentials, or bookings.
- A public caller cannot book inactive, stale, past, conflicting, malformed, or rate-limited slots.
- Two simultaneous attempts for the same host time range produce at most one confirmed internal booking and at most one Google event.
- A pending provider operation has a bounded deadline and cannot permanently block a time slot.
- A guest receives a Meet URL only from a successfully returned Google Calendar event conference entry point.
- A cancelled or rescheduled internal booking has a matching best-effort Google Calendar operation with recoverable failure status.
- The application deploys as a static Vite site and Netlify Functions with no in-memory state or local-file persistence dependency.

## Delivery Phases

1. Phase 1 documents this specification and the technical contracts.
2. Phase 2 creates repository scaffolding, migrations, base UI, and tooling.
3. Phase 3 implements identity authentication, sessions, data access, and protected routes.
4. Phase 4 implements event management, availability, slot generation, and booking concurrency controls.
5. Phase 5 implements Calendar authorization, FreeBusy, Google Meet event lifecycle, and error recovery.
6. Phase 6 implements public booking, embeds, and optional email delivery.
7. Phase 7 completes UI quality, security hardening, automated coverage, manual integration checks, and deployment documentation.
