import { google } from "googleapis";
import { decryptToken } from "../crypto.ts";
import type { SupabaseClient } from "@supabase/supabase-js";

interface CalendarConnectionRow {
  readonly id: string;
  readonly user_id: string;
  readonly status: string;
  readonly refresh_token_ciphertext: string;
  readonly refresh_token_iv: string;
  readonly refresh_token_tag: string;
  readonly encryption_key_version: number;
}

export type OAuth2Client = InstanceType<(typeof google)["auth"]["OAuth2"]>;

export async function createCalendarClient(
  supabase: SupabaseClient,
  userId: string,
): Promise<OAuth2Client> {
  const { data, error } = await supabase
    .from("calendar_connections")
    .select("*")
    .eq("user_id", userId)
    .eq("provider", "google")
    .eq("status", "connected")
    .single();

  if (error || !data) {
    throw new Error("No connected Google Calendar found. Please connect your calendar first.");
  }

  const row = data as unknown as CalendarConnectionRow;

  const ciphertext = Buffer.from(row.refresh_token_ciphertext, "base64");
  const iv = Buffer.from(row.refresh_token_iv, "base64");
  const tag = Buffer.from(row.refresh_token_tag, "base64");

  const refreshToken = decryptToken(ciphertext, iv, tag);

  const clientId = process.env["GOOGLE_CLIENT_ID"];
  const clientSecret = process.env["GOOGLE_CLIENT_SECRET"];

  if (!clientId || !clientSecret) {
    throw new Error("Google OAuth credentials are not configured.");
  }

  const oauth2Client = new google.auth.OAuth2(clientId, clientSecret);
  oauth2Client.setCredentials({ refresh_token: refreshToken });

  return oauth2Client;
}
