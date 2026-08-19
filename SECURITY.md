# Meetflow Security Design And Threat Model

## Security Objectives

- Keep Google Calendar credentials, Supabase privileged credentials, sessions, booking information, and provider identifiers confidential.
- Ensure only the owning host can mutate private resources.
- Ensure a booking is confirmed only once and only when a real Google Calendar event with a Meet conference has been created.
- Give public guests only the data required to select and confirm a time.
- Keep browser code untrusted and place authorization, validation, conflict checks, and provider calls in Netlify Functions.

## Trust Boundaries

| Boundary                          | Trusted data/actions              | Controls                                                                                          |
| --------------------------------- | --------------------------------- | ------------------------------------------------------------------------------------------------- |
| Guest browser to public API       | None beyond syntactic input       | Zod validation, rate limit, payload limits, origin/CORS policy, idempotency, server recalculation |
| Host browser to authenticated API | Verified Supabase session only    | Session verification, CSRF/origin validation, user ownership filters, RLS, server authorization   |
| Function to Supabase              | Service role only inside function | Environment-only key, restricted database helpers, RLS for browser clients, SQL RPC permissions   |
| Function to Google                | Encrypted server-held credentials | OAuth state, TLS, token encryption, scope minimization, provider error classification             |
| Embed host page to booking iframe | Public slug and theme only        | No credentials, allowlisted framing/CORS, strict `postMessage` origin checks                      |
| Operator to deployment            | Environment configuration         | Netlify/Supabase secret storage, `.gitignore`, `.env.example` placeholders, secret scanning in CI |

## Threat Register

| Threat                            | Risk                                    | Mitigations                                                                                                                                          | Verification                                                       |
| --------------------------------- | --------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------ |
| OAuth CSRF/code injection         | Account or Calendar connection takeover | OIDC PKCE/state/nonce through Supabase; separate hashed, short-lived, one-time Calendar state bound to host/action; exact callback URI               | Unit tests for state expiry/reuse/mismatch; manual OAuth checklist |
| OAuth token leakage               | Calendar compromise                     | Server-only client secret/exchange; encrypted refresh tokens; no token logs/URLs/browser responses; redacted errors                                  | Static secret scan; log redaction tests                            |
| Session hijacking                 | Host account access                     | Secure HttpOnly SameSite cookies, HTTPS, short-lived access token refresh, session verification on functions, logout/revocation                      | Auth route tests; production cookie inspection                     |
| XSS                               | Credential/session action abuse         | React escaping, no raw HTML from custom questions/descriptions, CSP, input length limits, safe link generation                                       | Component tests; CSP review; malicious-input manual test           |
| CSRF                              | Unauthorized host mutation              | SameSite cookies, origin/referer validation for state changes, CSRF token/double-submit control if cross-site requirements need it, no GET mutations | API tests for missing/foreign origin                               |
| SQL injection                     | Data exfiltration/modification          | Parameterized Supabase queries, fixed SQL RPC functions, Zod input contracts, least-privilege database roles                                         | API tests with injection strings; migration review                 |
| NoSQL injection                   | N/A for PostgreSQL                      | No document database query surface                                                                                                                   | Architecture review                                                |
| IDOR/BOLA                         | Cross-host private data changes         | `auth.uid()` RLS policies, explicit owner predicates, UUID validation, no predictable public IDs for dashboard objects                               | Tests that host A cannot read/mutate host B records                |
| Calendar privacy leak             | Disclosure of unrelated events          | Use FreeBusy only; discard event detail; return only available slots and generic conflict errors                                                     | Provider adapter tests, response schema review                     |
| Double booking/replay             | Duplicate meetings/conflicts            | Idempotency key unique constraint, range exclusion constraint, advisory lock, final provider recheck, deterministic provider identifier              | Parallel booking API tests and mocked retry tests                  |
| Booking spam                      | Capacity/cost abuse                     | Upstash IP and slug limits, honeypot/minimum completion time, request size limits, daily limits, optional CAPTCHA hook later                         | Rate-limit tests; load simulation in non-production                |
| Email enumeration                 | Discovering user identities             | No account lookup by email; generic auth/booking errors; public event response does not include host email                                           | API response tests                                                 |
| Malicious question/answer content | XSS/log poisoning/storage abuse         | Plain-text fields, strict count/length limits, React rendering, log redaction, no HTML interpretation                                                | Validation and UI rendering tests                                  |
| SSRF                              | Internal endpoint access                | No user-controlled outbound URLs; Google and Resend base URLs are fixed; redirects use vetted paths                                                  | Code review/allowlist test                                         |
| Open redirect                     | OAuth/session theft                     | Callback return targets are server-side fixed or allowlisted relative paths; reject absolute/foreign URLs                                            | OAuth callback tests                                               |
| Unsafe embed/frame                | Clickjacking or origin confusion        | Dashboard `frame-ancestors 'none'`; booking-only framing; allowlisted embedding; `postMessage` target origin validation                              | Header and cross-origin Playwright tests                           |
| CORS misconfiguration             | Private API access from hostile origin  | No wildcard on authenticated APIs; public CORS evaluates configured origin; cookies not used cross-origin                                            | Preflight/origin API tests                                         |
| Secret commits                    | Credential disclosure                   | `.gitignore`, `.env.example` placeholders only, Netlify env store, pre-commit/CI secret scanner guidance                                             | Git scan before release                                            |
| Sensitive logs                    | PII/token disclosure                    | Structured allowlist fields and redaction helper; no raw request body/provider errors                                                                | Unit test logger serialization                                     |
| Function/DB denial of service     | Availability/cost exhaustion            | Rate limits, max body size, date range caps, bounded query pagination, indexes, statement timeouts, no unbounded scans                               | Endpoint boundary/load tests                                       |
| Google API rate limit/outage      | Partial booking state                   | Two-minute provider deadline, at most three bounded retries, deterministic event lookup before retry/expiry, release only after terminal failure, no false confirmation | Mocked 429/5xx/network failure and deadline tests                  |
| Confirmation URL disclosure       | Meet-link disclosure                    | 256-bit confirmation secret stored only as a hash, header transport rather than query string, `Cache-Control: no-store`, `Referrer-Policy: no-referrer` | Secret-missing/invalid/cache-header API tests                       |
| Webhook forgery                   | Unauthorized state update               | No webhooks in initial release. Any future webhook requires provider signature verification, replay window, and idempotency                          | Future design gate                                                 |

## Authentication Controls

### Google identity

Supabase Auth is the well-maintained authentication provider for the official Google OIDC flow. Its configured Google provider is limited to identity scopes: `openid`, `email`, and `profile`. The Google client secret for this identity flow is configured in Supabase, never in Vite variables or Netlify Function code.

The identity flow and Calendar consent are distinct. A successful sign-in does not grant calendar read/write access. The dashboard clearly explains that Calendar must be connected separately before an event type using Google Meet can be activated.

### Calendar consent and scopes

The separate server authorization requests:

- `https://www.googleapis.com/auth/calendar.events` to create, update, and delete hosted meeting events.
- `https://www.googleapis.com/auth/calendar.events.freebusy` to exclude busy periods without reading event details.

These are sensitive scopes. Public production use requires configuring the Google OAuth consent screen accurately and may require Google verification. The operator must provide a privacy policy, authorized domain, accurate scope justification, and tested redirect URI. The app does not request broad `calendar` scope.

### Credential encryption

- Refresh tokens are encrypted with AES-256-GCM before write using an environment-held 32-byte `TOKEN_ENCRYPTION_KEY`.
- The encrypted database record contains version, IV, ciphertext, and authentication tag, not plaintext.
- Key rotation is versioned: new writes use the active key version; a controlled operational migration re-encrypts old records before retiring a key.
- Decryption exists only in server modules immediately before a Google API call. Plaintext is kept in memory only for the operation and never logged.
- Calendar disconnect, invalid grant confirmation, and user deletion delete encrypted credentials.

## Authorization Model

### Browser database access

Browser clients use the Supabase anonymous key only for supported identity-flow initiation. The authenticated session stays in secure HTTP-only cookies managed by Netlify Functions, not browser storage. RLS permits a signed-in user to select and mutate rows they own only where direct browser data access is deliberately enabled; the initial dashboard uses function APIs. Sensitive calendar credential columns are never selectable by browser roles. Public event views use a narrowly shaped function response rather than a broad table policy.

### Server database access

Netlify Functions use the Supabase service role only where required and must independently validate the calling session and owner relationship before operating. A service role key is not sent to the client. Functions do not proxy arbitrary table access.

### Public access

Public callers access only event presentation, bounded availability, booking submission, and narrow confirmation data keyed by a random booking public ID. Requests never return database UUIDs where a public opaque identifier is sufficient.

Booking confirmation additionally requires a separate 256-bit `confirmation_secret`. It is generated once, stored as a SHA-256 hash, compared in constant time, and accepted only in the `X-Booking-Confirmation` request header. Confirmation responses set `Cache-Control: no-store, private` and `Referrer-Policy: no-referrer`; the raw secret is never included in a URL, log, or persistence layer.

## Input And Output Handling

- Every endpoint has a Zod schema with strict object parsing, expected types, and length/count/range limits.
- Request bodies are rejected over a small endpoint-specific limit before JSON parsing. Booking answers have a total payload cap.
- All date-times must be ISO/RFC 3339 instants for booking API calls. Local times are accepted only by validated dashboard configuration schemas with an explicit IANA zone.
- Text is stored and rendered as plain text unless a future sanitization policy expressly permits constrained markup.
- Error responses contain a stable code and safe message. Internal provider/database details, stack traces, IDs, and token hints stay server-side.

## CSRF, CORS, And Headers

### CSRF

Authenticated mutation endpoints require a valid session plus an allowed same-origin `Origin` header. Requests without an origin, mismatched origin, unsafe content type, or absent anti-CSRF token where required are rejected. SameSite=Lax cookies mitigate top-level cross-site POSTs; origin validation remains mandatory rather than relying only on SameSite.

Public booking requests do not authenticate with cookies. They use rate limits, idempotency, and abuse controls instead of accepting a cross-origin credentialed request.

### CORS

- Dashboard and identity/session APIs do not set permissive CORS; browsers must be same-origin.
- Public availability and booking APIs may return `Access-Control-Allow-Origin` only when the request origin matches `ALLOWED_EMBED_ORIGINS` or the app origin. `Vary: Origin` is required.
- Credentialed cross-origin requests are not supported.
- Preflight supports only documented public methods and headers.

### Required security headers

Headers are configured through Netlify for static responses and explicitly added by functions where appropriate.

```text
Strict-Transport-Security: max-age=31536000; includeSubDomains; preload
X-Content-Type-Options: nosniff
Referrer-Policy: strict-origin-when-cross-origin
Permissions-Policy: camera=(), microphone=(), geolocation=(), payment=(), usb=()
Cross-Origin-Opener-Policy: same-origin
Cross-Origin-Resource-Policy: same-site
Content-Security-Policy: default-src 'self'; base-uri 'self'; object-src 'none'; ...
```

Dashboard pages use `Content-Security-Policy: frame-ancestors 'none'`. Public booking pages use a deliberately restricted `frame-ancestors` policy compatible with configured customer origins. The exact production CSP is tested against Supabase and Google callback requirements before release; it does not use a blanket `unsafe-inline` policy if nonce/hash support can avoid it.

## Data Retention And Deletion

- Hosts can disconnect Calendar at any time; credentials are deleted immediately and event types requiring Google Meet become unavailable.
- A user deletion operation authenticates the user, revokes/deletes connection data where possible, cancels future provider events according to the disclosed policy, deletes credentials first, then cascades owned configuration and bookings. The exact retention policy for legal/accounting needs must be approved by the operator before launch.
- Audit logs use opaque identifiers and minimal action metadata. They are retained for a documented, bounded operational period and are not a substitute for full booking data.
- Backups and Supabase point-in-time recovery retention are configured by the operator and disclosed in the privacy policy.

## Security Verification Checklist

- Run dependency audit and secret scan before each production deployment.
- Verify cookies have Secure, HttpOnly, SameSite, path, and expiry attributes in a production HTTPS browser session.
- Verify state/nonce/PKCE rejection paths for sign-in and Calendar authorization.
- Verify RLS and function authorization using two independent test users.
- Verify logged payloads contain no secrets, authorization headers, guest email, names, or answer text.
- Verify CORS and frame headers with an allowed and disallowed external origin.
- Verify parallel same-slot bookings result in one accepted reservation.
- Verify provider denial, invalid_grant, 429, timeout, and insert failure do not report a confirmed meeting.
- Verify pending booking retries are capped, deadline expiry releases a slot only through the terminal failure path, and deterministic provider lookup finalizes an event created during an ambiguous request.
- Verify confirmation responses reject absent/incorrect secrets and send no-store/no-referrer headers.
- Complete the manual Google OAuth/Calendar checklist in `DEPLOYMENT.md` with production-like credentials.
