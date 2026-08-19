import type { Context } from "@netlify/functions";
import { createHash } from "node:crypto";
import { google } from "googleapis";
import { encryptToken } from "../../src/lib/crypto.ts";
import { requireAuthenticatedUser, getSupabaseServiceClient } from "./_lib/supabase.ts";
import { toErrorResponse, BadRequestError, UnauthorizedError } from "./_lib/errors.ts";
import { enforceOAuthCallbackRateLimit, extractClientIp } from "./_lib/rate-limit.ts";

export default async function handler(request: Request, context: Context): Promise<Response> {
  const requestId = context.requestId ?? crypto.randomUUID();

  try {
    if (request.method !== "GET") {
      throw new BadRequestError("Method not allowed.");
    }

    const user = await requireAuthenticatedUser(request);

    const clientIp = extractClientIp(request);
    await enforceOAuthCallbackRateLimit(`${clientIp}:${user.id}`);

    const url = new URL(request.url);
    const code = url.searchParams.get("code");
    const returnedState = url.searchParams.get("state");
    const errorParam = url.searchParams.get("error");

    if (errorParam) {
      throw new BadRequestError(`Google authorization denied: ${errorParam}`);
    }

    if (!code || !returnedState) {
      throw new BadRequestError("Missing authorization code or state parameter.");
    }

    const serviceClient = getSupabaseServiceClient();

    const stateHash = createHash("sha256").update(returnedState).digest();

    const { data: stateRecord, error: stateError } = await serviceClient
      .from("oauth_authorization_states")
      .select("id, user_id, expires_at, used_at")
      .eq("state_hash", stateHash)
      .eq("purpose", "google_calendar_connect")
      .single();

    if (stateError || !stateRecord) {
      throw new UnauthorizedError("Invalid or expired authorization state.");
    }

    const record = stateRecord as unknown as {
      id: string;
      user_id: string;
      expires_at: string;
      used_at: string | null;
    };

    if (record.used_at) {
      throw new BadRequestError("Authorization state has already been used.");
    }

    if (new Date(record.expires_at) < new Date()) {
      throw new BadRequestError("Authorization state has expired. Please try again.");
    }

    if (record.user_id !== user.id) {
      throw new UnauthorizedError("Authorization state does not match the current session.");
    }

    const clientId = process.env["GOOGLE_CLIENT_ID"];
    const clientSecret = process.env["GOOGLE_CLIENT_SECRET"];
    const redirectUri = process.env["GOOGLE_CALENDAR_REDIRECT_URI"];
    const appOrigin = process.env["APP_ORIGIN"];

    if (!clientId || !clientSecret || !redirectUri) {
      throw new BadRequestError("Google OAuth credentials are not configured.");
    }

    const oauth2Client = new google.auth.OAuth2(clientId, clientSecret, redirectUri);

    const { tokens } = await oauth2Client.getToken(code);

    const refreshToken = tokens["refresh_token"];
    if (!refreshToken) {
      throw new BadRequestError("No refresh token received from Google. Please grant offline access.");
    }

    const encrypted = encryptToken(refreshToken);

    const { error: upsertError } = await serviceClient
      .from("calendar_connections")
      .upsert(
        {
          user_id: user.id,
          provider: "google",
          status: "connected",
          calendar_id: "primary",
          refresh_token_ciphertext: encrypted.ciphertext.toString("base64"),
          refresh_token_iv: encrypted.iv.toString("base64"),
          refresh_token_tag: encrypted.tag.toString("base64"),
          encryption_key_version: encrypted.keyVersion,
          scope_set: ["calendar.events", "calendar.events.freebusy"],
          last_verified_at: new Date().toISOString(),
        },
        { onConflict: "user_id" },
      );

    if (upsertError) throw upsertError;

    await serviceClient
      .from("oauth_authorization_states")
      .update({ used_at: new Date().toISOString() })
      .eq("id", record.id);

    const dashboardUrl = `${appOrigin ?? ""}/dashboard/calendar`;

    return new Response(null, {
      status: 302,
      headers: {
        Location: dashboardUrl,
        "Cache-Control": "no-store",
      },
    });
  } catch (error) {
    return toErrorResponse(error, requestId);
  }
}
