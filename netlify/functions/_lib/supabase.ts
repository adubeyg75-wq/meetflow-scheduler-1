import { createClient, type SupabaseClient, type User } from "@supabase/supabase-js";
import { UnauthorizedError } from "./errors.ts";

const _SUPABASE_URL = process.env["SUPABASE_URL"];
const _SUPABASE_ANON_KEY = process.env["SUPABASE_ANON_KEY"];
const _SUPABASE_SERVICE_ROLE_KEY = process.env["SUPABASE_SERVICE_ROLE_KEY"];

if (!_SUPABASE_URL) throw new Error("SUPABASE_URL is required.");
if (!_SUPABASE_ANON_KEY) throw new Error("SUPABASE_ANON_KEY is required.");
if (!_SUPABASE_SERVICE_ROLE_KEY) throw new Error("SUPABASE_SERVICE_ROLE_KEY is required.");

const SUPABASE_URL: string = _SUPABASE_URL;
const SUPABASE_ANON_KEY: string = _SUPABASE_ANON_KEY;
const SUPABASE_SERVICE_ROLE_KEY: string = _SUPABASE_SERVICE_ROLE_KEY;

let _anonClient: SupabaseClient | null = null;
let _serviceClient: SupabaseClient | null = null;

export function getSupabaseAnonClient(): SupabaseClient {
  if (!_anonClient) {
    _anonClient = createClient(SUPABASE_URL, SUPABASE_ANON_KEY, {
      auth: { autoRefreshToken: false, persistSession: false },
    });
  }
  return _anonClient;
}

export function getSupabaseServiceClient(): SupabaseClient {
  if (!_serviceClient) {
    _serviceClient = createClient(SUPABASE_URL, SUPABASE_SERVICE_ROLE_KEY, {
      auth: { autoRefreshToken: false, persistSession: false },
    });
  }
  return _serviceClient;
}

function parseCookies(header: string | null): Map<string, string> {
  const map = new Map<string, string>();
  if (!header) return map;

  for (const pair of header.split("; ")) {
    const eqIndex = pair.indexOf("=");
    if (eqIndex <= 0) continue;
    const key = pair.slice(0, eqIndex);
    const value = pair.slice(eqIndex + 1);
    map.set(key, decodeURIComponent(value));
  }
  return map;
}

function extractAccessToken(cookies: Map<string, string>): string | null {
  for (const [key, value] of cookies) {
    if (!key.startsWith("sb-") || !key.endsWith("-auth-token")) continue;
    try {
      const decoded = JSON.parse(Buffer.from(value, "base64").toString("utf-8"));
      if (typeof decoded === "object" && decoded !== null && typeof decoded["access_token"] === "string") {
        return decoded["access_token"];
      }
    } catch {
      continue;
    }
  }
  return null;
}

export interface AuthenticatedUser {
  id: string;
  email: string;
  displayName: string;
}

export async function requireAuthenticatedUser(request: Request): Promise<AuthenticatedUser> {
  const cookieHeader = request.headers.get("Cookie");
  const cookies = parseCookies(cookieHeader);
  const accessToken = extractAccessToken(cookies);

  if (!accessToken) {
    throw new UnauthorizedError("No active session. Please sign in.");
  }

  const client = getSupabaseAnonClient();
  const { data, error } = await client.auth.getUser(accessToken);

  if (error || !data.user) {
    throw new UnauthorizedError("Session expired. Please sign in again.");
  }

  const user: User = data.user;
  const email = user.email;
  if (!email) {
    throw new UnauthorizedError("User email is required.");
  }

  const serviceClient = getSupabaseServiceClient();
  const { data: profile, error: profileError } = await serviceClient
    .from("users")
    .select("display_name")
    .eq("id", user.id)
    .single();

  if (profileError || !profile) {
    throw new UnauthorizedError("User profile not found.");
  }

  return {
    id: user.id,
    email,
    displayName: (profile as { display_name: string }).display_name,
  };
}
