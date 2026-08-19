function parseOrigins(raw: string): string[] {
  return raw
    .split(",")
    .map((o) => o.trim())
    .filter(Boolean);
}

function resolveAllowedOrigins(): string[] {
  const env = process.env["ALLOWED_EMBED_ORIGINS"];
  if (env && env.trim().length > 0) {
    return parseOrigins(env);
  }
  const appOrigin = process.env["APP_ORIGIN"];
  return appOrigin ? [appOrigin] : [];
}

export interface CorsHeaders extends Record<string, string> {
  "Access-Control-Allow-Origin": string;
  "Access-Control-Allow-Methods": string;
  "Access-Control-Allow-Headers": string;
  "Vary": string;
}

export function getAllowedOrigin(request: Request): string | null {
  const origin = request.headers.get("Origin");
  if (!origin) return null;

  const allowed = resolveAllowedOrigins();
  if (allowed.length === 0) return null;
  if (allowed.includes(origin)) return origin;
  return null;
}

export function buildCorsHeaders(request: Request): CorsHeaders | null {
  const allowedOrigin = getAllowedOrigin(request);
  if (!allowedOrigin) return null;

  return {
    "Access-Control-Allow-Origin": allowedOrigin,
    "Access-Control-Allow-Methods": "GET, POST, OPTIONS",
    "Access-Control-Allow-Headers": "Content-Type",
    "Vary": "Origin",
  };
}

export function buildDashboardCorsHeaders(request: Request): CorsHeaders | null {
  const origin = request.headers.get("Origin");
  const appOrigin = process.env["APP_ORIGIN"];
  if (!origin || !appOrigin || origin !== appOrigin) return null;

  return {
    "Access-Control-Allow-Origin": appOrigin,
    "Access-Control-Allow-Methods": "GET, POST, PUT, PATCH, DELETE, OPTIONS",
    "Access-Control-Allow-Headers": "Content-Type",
    "Vary": "Origin",
  };
}

export function handleOptions(_request: Request, headers: CorsHeaders): Response {
  return new Response(null, { status: 204, headers });
}
