# Meetflow Deployment Guide

## Deployment Model

Meetflow deploys as a Vite static application plus TypeScript Netlify Functions. Supabase provides persistent PostgreSQL and host identity sessions. Google Cloud provides OAuth and Calendar API access. Upstash Redis provides distributed rate limiting. Resend is optional for application-branded email; Google Calendar invitations are managed by Google Calendar event creation.

Netlify Functions are ephemeral. The application must not depend on in-memory rate limits, local files, SQLite, or long-running workers. Booking state, OAuth state, idempotency, and provider operations are stored durably in Supabase/Upstash.

## Prerequisites

- Node.js current active LTS (exact version pinned in Phase 2 `.nvmrc`/package engines).
- Netlify account and site.
- Supabase project with database access and Auth enabled.
- Google Cloud project under an organization/account permitted to configure OAuth consent and Calendar API.
- Upstash Redis database for production rate limiting.
- Optional Resend account and verified sending domain.
- A production HTTPS domain configured in Netlify before public Google OAuth launch.

## Environment Variables

Create values in Netlify's encrypted environment-variable store. Do not commit `.env`, use browser-exposed secrets, or reuse development credentials in production.

| Variable                       | Visibility              | Required    | Purpose                                                                              |
| ------------------------------ | ----------------------- | ----------- | ------------------------------------------------------------------------------------ |
| `VITE_SUPABASE_URL`            | Browser-safe            | Yes         | Supabase project URL                                                                 |
| `VITE_SUPABASE_ANON_KEY`       | Browser-safe            | Yes         | Supabase anonymous publishable key; protected by RLS                                 |
| `SUPABASE_URL`                 | Server only             | Yes         | Same project URL for functions                                                       |
| `SUPABASE_SERVICE_ROLE_KEY`    | Server only             | Yes         | Privileged key, Netlify Functions only                                               |
| `GOOGLE_CLIENT_ID`             | Server only             | Yes         | Google web OAuth client ID for separate Calendar connection                          |
| `GOOGLE_CLIENT_SECRET`         | Server only             | Yes         | Google web OAuth client secret, functions only                                       |
| `GOOGLE_CALENDAR_REDIRECT_URI` | Server only             | Yes         | Exact HTTPS callback URL, `/api/google-calendar/callback`                            |
| `TOKEN_ENCRYPTION_KEY`         | Server only             | Yes         | Base64-encoded random 32-byte AES-256-GCM key                                        |
| `APP_ORIGIN`                   | Server only             | Yes         | Canonical HTTPS application origin with no trailing slash                            |
| `ALLOWED_EMBED_ORIGINS`        | Server only             | Yes         | Comma-separated HTTPS origins approved to call public embed APIs/frame booking pages |
| `UPSTASH_REDIS_REST_URL`       | Server only             | Yes         | Upstash Redis REST URL                                                               |
| `UPSTASH_REDIS_REST_TOKEN`     | Server only             | Yes         | Upstash Redis REST token                                                             |
| `RESEND_API_KEY`               | Server only             | No          | Enables branded transactional email                                                  |
| `EMAIL_FROM`                   | Server only             | Conditional | Verified Resend sender, required if Resend key is configured                         |
| `SENTRY_DSN`                   | Browser/server optional | No          | Optional error reporting, only after PII scrubbing policy is configured              |

Generate `TOKEN_ENCRYPTION_KEY` with a cryptographically secure generator, for example:

```bash
node -e "console.log(require('crypto').randomBytes(32).toString('base64'))"
```

Use a cryptographically secure secret manager/key generator in production when available. Store a key-version runbook before rotating this value; changing it without re-encryption makes existing Calendar refresh tokens unreadable.

## Supabase Setup

1. Create a Supabase project in the production region closest to expected hosts.
2. In Authentication, enable Google provider for host identity sign-in.
3. Create a separate Google OAuth web client or configure the approved identity client in Supabase according to Supabase's Google provider documentation. Do not reuse client-secret values in browser code.
4. Configure Supabase Auth site URL as `https://YOUR_DOMAIN`.
5. Add server callback redirect URLs for production and local development:

```text
https://YOUR_DOMAIN/api/auth/callback
http://localhost:8888/api/auth/callback
```

6. Apply versioned migrations in `supabase/migrations/` after Phase 2:

```bash
npx supabase login
npx supabase link --project-ref YOUR_PROJECT_REF
npx supabase db push
```

7. Confirm RLS is enabled on every application table and test policies with two hosts before production release.
8. Copy the project URL, anonymous key, and service-role key to the correct Netlify variable scopes. The service-role key is never added to a `VITE_` variable.

## Google Cloud Setup

Identity and Calendar consent are deliberately separate.

### Host identity sign-in

Configure Supabase Auth Google provider with client credentials that allow only identity sign-in. The exact authorized redirect URI is shown by the Supabase Google provider setup UI and must be copied exactly to Google Cloud. Configure these authorized JavaScript origins only as required by the Supabase flow:

```text
https://YOUR_SUPABASE_PROJECT.supabase.co
https://YOUR_DOMAIN
http://localhost:5173
```

Do not request Calendar scopes in this identity provider setup.

### Calendar connection

1. Enable **Google Calendar API** in the Google Cloud project.
2. Configure OAuth consent screen branding, authorized domain, support email, privacy-policy URL, and scope justification.
3. Create an OAuth 2.0 **Web application** client dedicated to server-side Calendar connection.
4. Add exact authorized redirect URIs:

```text
https://YOUR_DOMAIN/api/google-calendar/callback
http://localhost:8888/api/google-calendar/callback
```

The local callback assumes `netlify dev`. Do not register wildcard redirect URIs.

5. Add the exact authorized JavaScript origins only if Google requires them for another browser-based Google flow. The Calendar connection itself is server-side and does not need a browser client secret:

```text
https://YOUR_DOMAIN
http://localhost:5173
```

6. Configure and justify only these Calendar scopes:

```text
https://www.googleapis.com/auth/calendar.events
https://www.googleapis.com/auth/calendar.events.freebusy
```

7. Place Calendar client ID/secret and callback URI into Netlify environment variables. Never prefix them with `VITE_`.
8. Keep the application in test mode only while test users are explicitly managed. Before public use, submit Google verification if required for these sensitive scopes. Verification requirements and review timelines are controlled by Google.

The app creates events with `conferenceDataVersion=1` and a unique `conferenceData.createRequest.requestId`; it reads the actual returned conference entry point rather than constructing a Meet URL.

## Upstash Rate Limiting Setup

1. Create an Upstash Redis database in a region appropriate for Netlify functions/users.
2. Copy REST URL and token to Netlify server-only environment variables.
3. Limits are configured in `netlify/functions/_lib/rate-limit.ts` using `@upstash/ratelimit` sliding window:

| Endpoint                    | Key Pattern             | Limit                 | Window |
| --------------------------- | ----------------------- | --------------------- | ------ |
| `POST /api/bookings`        | `{ip}:{eventSlug}`      | 5 requests per window | 60s    |
| `GET /api/auth/callback`    | `{ip}:{userId}`         | 20 requests per hour  | 3600s  |
| `GET /api/google-calendar/*`| `{ip}:{userId}`         | 10 requests per hour  | 3600s  |

4. Rate limit responses include headers: `X-RateLimit-Limit`, `X-RateLimit-Remaining`, `X-RateLimit-Reset`.
5. Exceeded limits return HTTP 429 with error code `RATE_LIMITED`.
6. Monitor false positives and abuse; adjust limits as operational measurements require. Do not replace distributed limits with in-memory Maps in production.

## Optional Resend Setup

1. Verify a sending domain in Resend and create a restricted API key.
2. Set `RESEND_API_KEY` and `EMAIL_FROM` on Netlify.
3. Test confirmation/cancellation templates using a development address.
4. If unconfigured, booking remains functional. The UI must say that email delivery is unavailable rather than pretending a confirmation was sent.

Google Calendar invitations use the Calendar API `sendUpdates` behavior and are separate from Resend mail. The final product documents this distinction in host settings.

## Netlify Configuration

Phase 2 creates `netlify.toml` with these required concepts:

```toml
[build]
  command = "npm run build"
  publish = "dist"
  functions = "netlify/functions"

[[redirects]]
  from = "/api/*"
  to = "/.netlify/functions/:splat"
  status = 200

[[redirects]]
  from = "/*"
  to = "/index.html"
  status = 200
```

Functions may instead declare paths directly through Netlify function configuration; the final config will not duplicate or conflict with that routing. Static headers and function responses apply the security policy described in `SECURITY.md`.

Deploy steps after Phase 2:

```bash
npm ci
npm run format:check
npm run typecheck
npm run lint
npm test
npx playwright test
npm run build
npx netlify deploy
npx netlify deploy --prod
```

Commands are planned and are not available until scaffold/package scripts exist.

## Local Development

1. Copy `.env.example` to `.env` after Phase 2 and fill development-only credentials locally. Never commit it.
2. Apply migrations to a local Supabase stack or a dedicated development Supabase project.
3. Run the application through Netlify so function routing and environment behavior match production:

```bash
npx netlify dev
```

4. Register the local Google Calendar callback `http://localhost:8888/api/google-calendar/callback` exactly. Register `http://localhost:8888/api/auth/callback` as the local Supabase identity callback and use `netlify dev` for all identity-flow testing.
5. Use separate Google test accounts and a non-production calendar for all manual Calendar tests.

## CORS And Embed Configuration

1. Set `APP_ORIGIN` to the canonical production origin.
2. Set `ALLOWED_EMBED_ORIGINS` to exact customer/site origins, for example:

```text
https://www.example.com,https://partner.example
```

3. Public routes emit `Access-Control-Allow-Origin` only for the app origin or one of those values and emit `Vary: Origin`.
4. Authenticated dashboard/API routes do not permit cross-origin credentialed calls.
5. The public `/book/:slug` page is allowed in iframe embeddings. Dashboard and host settings routes send `frame-ancestors 'none'`.
6. Test the included `examples/host-site/` from a distinct local origin before production deployment.

## Production Domain Cutover

1. Configure custom domain and HTTPS in Netlify.
2. Set `APP_ORIGIN` and `GOOGLE_CALENDAR_REDIRECT_URI` to the canonical HTTPS domain.
3. Add the canonical Google OAuth callback URI and Supabase redirect URL.
4. Update Google OAuth consent-screen authorized domain/privacy policy URLs.
5. Update allowed embed origins with exact scheme and host.
6. Redeploy after environment changes.
7. Test sign-in, calendar connection, public booking, and iframe booking against the canonical domain; do not use a Netlify preview URL for final OAuth validation unless explicitly registered.

## Manual Google Integration Checklist

Automated tests mock Google API calls. Complete this checklist with a non-production calendar before asserting live integration is working.

- [ ] Google identity sign-in succeeds without showing Calendar permissions.
- [ ] Cancelled identity sign-in returns a safe error and no dashboard session.
- [ ] Calendar connect displays only the two documented Calendar scopes.
- [ ] Calendar consent denial does not create a connection row with credentials.
- [ ] Callback state mismatch, expired state, and replay are rejected.
- [ ] Calendar connection uses the host's Google `primary` calendar without requesting calendar-list scope or exposing a calendar ID.
- [ ] Public availability excludes a manually created busy event but does not reveal its title.
- [ ] Booking creates one Calendar event with correct local date/time, guest attendee, and a real Google Meet link.
- [ ] Meet URL returned to guest exactly matches provider-created conference data.
- [ ] Repeating the same booking request does not create a second Calendar event.
- [ ] Revoking Calendar access in Google marks connection as reauthorization-required on next operation.
- [ ] Host cancellation cancels/updates provider event and sends expected guest notification behavior.
- [ ] Host reschedule preserves old booking until replacement is confirmed.
- [ ] Daylight-saving transition dates create expected local times and do not expose nonexistent times.

## Deployment Checklist

### 1. Supabase Setup
- [ ] Create a Supabase project in the production region closest to expected hosts.
- [ ] Enable Google provider in Authentication for host identity sign-in.
- [ ] Configure Supabase Auth site URL as `https://YOUR_DOMAIN`.
- [ ] Add callback redirect URLs: `https://YOUR_DOMAIN/api/auth/callback` and `http://localhost:8888/api/auth/callback`.
- [ ] Apply migrations: `npx supabase login && npx supabase link --project-ref YOUR_PROJECT_REF && npx supabase db push`.
- [ ] Confirm RLS is enabled on every application table (`users`, `event_types`, `availability_rules`, `availability_exceptions`, `bookings`, `calendar_connections`, `oauth_authorization_states`).
- [ ] Test RLS policies with two different host accounts before production release.
- [ ] Copy project URL, anonymous key, and service-role key to Netlify environment variables.

### 2. Google Cloud Console Setup
- [ ] Create a Google Cloud project and enable Google Calendar API.
- [ ] Configure OAuth consent screen with branding, authorized domain, support email, and privacy-policy URL.
- [ ] Create an OAuth 2.0 Web Application client dedicated to server-side Calendar connection.
- [ ] Add exact authorized redirect URIs: `https://YOUR_DOMAIN/api/google-calendar/callback` and `http://localhost:8888/api/google-calendar/callback`.
- [ ] Configure only these Calendar scopes:
  ```
  https://www.googleapis.com/auth/calendar.events
  https://www.googleapis.com/auth/calendar.events.freebusy
  ```
- [ ] Place Calendar client ID/secret and callback URI into Netlify environment variables (never prefix with `VITE_`).
- [ ] If using Google sign-in via Supabase, configure a separate identity OAuth client with only `openid email profile` scopes.
- [ ] Submit Google OAuth verification before public use if required for these sensitive scopes.

### 3. Upstash Redis Setup
- [ ] Create an Upstash Redis database in a region appropriate for Netlify functions/users.
- [ ] Copy REST URL and token to Netlify server-only environment variables: `UPSTASH_REDIS_REST_URL` and `UPSTASH_REDIS_REST_TOKEN`.
- [ ] Verify rate limiting is active by checking `X-RateLimit-*` headers on `POST /api/bookings`.

### 4. Netlify Deployment
- [ ] Connect the GitHub repository to Netlify.
- [ ] Set build command: `npm run build`, publish directory: `dist`, functions directory: `netlify/functions`.
- [ ] Set all environment variables in Netlify's encrypted environment-variable store (see Environment Variables table above).
- [ ] Generate `TOKEN_ENCRYPTION_KEY`:
  ```bash
  node -e "console.log(require('crypto').randomBytes(32).toString('base64'))"
  ```
- [ ] Verify the production build passes: `npm ci && npm run typecheck && npm run lint && npm test && npm run build`.
- [ ] Deploy: `npx netlify deploy --prod`.

### 5. Custom Domain & CORS
- [ ] Configure custom domain and HTTPS in Netlify.
- [ ] Set `APP_ORIGIN` to the canonical production origin (e.g., `https://meetflow.app`).
- [ ] Set `GOOGLE_CALENDAR_REDIRECT_URI` to the canonical HTTPS domain callback.
- [ ] Update Google OAuth consent-screen authorized domain and privacy policy URLs.
- [ ] Set `ALLOWED_EMBED_ORIGINS` to exact customer/site origins (comma-separated).
- [ ] Redeploy after environment changes.
- [ ] Test sign-in, calendar connection, public booking, and iframe booking against the canonical domain.

### 6. Security Verification
- [ ] No `.env` or credential material appears in Git status, tracked files, browser bundle, or build logs.
- [ ] CSP headers are set correctly: `frame-ancestors 'none'` on `/dashboard/*`, `frame-ancestors 'self'` on `/book/*`.
- [ ] CORS headers return `Vary: Origin` on public API responses.
- [ ] Rate limit headers (`X-RateLimit-*`) are returned on `POST /api/bookings`.
- [ ] HTTP 429 is returned when rate limits are exceeded.
- [ ] Error responses do not leak internal details (stack traces, database errors).
- [ ] Calendar refresh tokens are encrypted at rest with AES-256-GCM.
- [ ] Confirmation secrets are hashed with SHA-256 before storage.
- [ ] OAuth state values are hashed before storage and validated on callback.
- [ ] Manual Google integration checklist is complete and recorded without storing tokens/PII.

### 7. Post-Deploy Smoke Test
- [ ] Visit `/dashboard` and sign in with Google.
- [ ] Create an event type with slug `test-meeting`.
- [ ] Connect Google Calendar.
- [ ] Visit `/book/test-meeting` and verify the public booking page renders.
- [ ] Select a date and verify slots are displayed.
- [ ] Complete a booking and verify a Google Calendar event is created with a Meet link.
- [ ] Verify rate limiting headers are returned on the booking response.
- [ ] Test the embed script by adding `<script src="https://YOUR_DOMAIN/embed.js" data-event="test-meeting"></script>` to a test page.

## Official References

- [Netlify Functions overview](https://docs.netlify.com/functions/overview/)
- [Supabase Auth with Google](https://supabase.com/docs/guides/auth/social-login/auth-google)
- [Google OAuth 2.0 for web server applications](https://developers.google.com/identity/protocols/oauth2/web-server)
- [Google Calendar API scopes](https://developers.google.com/workspace/calendar/api/auth)
- [Google Calendar FreeBusy query](https://developers.google.com/workspace/calendar/api/v3/reference/freebusy/query)
- [Google Calendar event insertion](https://developers.google.com/workspace/calendar/api/v3/reference/events/insert)
- [Google Calendar conference data](https://developers.google.com/workspace/calendar/api/concepts/events-calendars#conferencing)
- [Google OAuth app verification](https://support.google.com/cloud/answer/7454865)
