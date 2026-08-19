import type { Context } from "@netlify/functions";
import { randomBytes, createHash } from "node:crypto";
import { requireAuthenticatedUser, getSupabaseServiceClient } from "./_lib/supabase.ts";
import { toErrorResponse, BadRequestError } from "./_lib/errors.ts";
import { enforceOAuthInitRateLimit, extractClientIp } from "./_lib/rate-limit.ts";

const STATE_TTL_MS = 5 * 60 * 1_000;
const GOOGLE_AUTH_ENDPOINT = "https://accounts.google.com/o/oauth2/v2/auth";
const GOOGLE_SCOPES = [
  "https://www.googleapis.com/auth/calendar.events",
  "https://www.googleapis.com/auth/calendar.events.freebusy",
];

export default async function handler(request: Request, context: Context): Promise<Response> {
  const requestId = context.requestId ?? crypto.randomUUID();

  try {
    if (request.method !== "GET") {
      throw new BadRequestError("Method not allowed.");
    }

    const user = await requireAuthenticatedUser(request);

    const clientIp = extractClientIp(request);
    await enforceOAuthInitRateLimit(`${clientIp}:${user.id}`);

    const clientId = process.env["GOOGLE_CLIENT_ID"];
    const redirectUri = process.env["GOOGLE_CALENDAR_REDIRECT_URI"];

    if (!clientId || !redirectUri) {
      throw new BadRequestError("Google OAuth is not configured.");
    }

    const rawState = randomBytes(32).toString("base64url");
    const stateHash = createHash("sha256").update(rawState).digest();

    const serviceClient = getSupabaseServiceClient();
    const expiresAt = new Date(Date.now() + STATE_TTL_MS).toISOString();

    const { error: insertError } = await serviceClient
      .from("oauth_authorization_states")
      .insert({
        user_id: user.id,
        state_hash: stateHash,
        purpose: "google_calendar_connect",
        expires_at: expiresAt,
      });

    if (insertError) throw insertError;

    const params = new URLSearchParams({
      client_id: clientId,
      redirect_uri: redirectUri,
      response_type: "code",
      scope: GOOGLE_SCOPES.join(" "),
      state: rawState,
      access_type: "offline",
      prompt: "consent",
    });

    const redirectUrl = `${GOOGLE_AUTH_ENDPOINT}?${params.toString()}`;

    return new Response(null, {
      status: 302,
      headers: {
        Location: redirectUrl,
        "Cache-Control": "no-store",
      },
    });
  } catch (error) {
    return toErrorResponse(error, requestId);
  }
}
