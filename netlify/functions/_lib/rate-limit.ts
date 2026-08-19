import { Ratelimit } from "@upstash/ratelimit";
import { Redis } from "@upstash/redis";
import { RateLimitExceededError } from "./errors.ts";

let _redis: Redis | null = null;
let _redisAvailable: boolean | null = null;

function isRedisAvailable(): boolean {
  if (_redisAvailable !== null) return _redisAvailable;
  const url = process.env["UPSTASH_REDIS_REST_URL"];
  const token = process.env["UPSTASH_REDIS_REST_TOKEN"];
  _redisAvailable = !!(url && token);
  return _redisAvailable;
}

function getRedis(): Redis {
  if (!_redis) {
    const url = process.env["UPSTASH_REDIS_REST_URL"];
    const token = process.env["UPSTASH_REDIS_REST_TOKEN"];
    if (!url || !token) {
      throw new Error("UPSTASH_REDIS_REST_URL and UPSTASH_REDIS_REST_TOKEN are required.");
    }
    _redis = new Redis({ url, token });
  }
  return _redis;
}

interface RateLimitConfig {
  windowSeconds: number;
  maxRequests: number;
  prefix: string;
}

interface RateLimitResult {
  allowed: boolean;
  limit: number;
  remaining: number;
  reset: number;
}

function createLimiter(config: RateLimitConfig): Ratelimit {
  return new Ratelimit({
    redis: getRedis(),
    limiter: Ratelimit.slidingWindow(config.maxRequests, `${config.windowSeconds}s`),
    analytics: true,
    prefix: `meetflow:${config.prefix}`,
  });
}

const BOOKING_LIMIT: RateLimitConfig = {
  windowSeconds: 60,
  maxRequests: 5,
  prefix: "booking",
};

const OAUTH_INIT_LIMIT: RateLimitConfig = {
  windowSeconds: 3600,
  maxRequests: 10,
  prefix: "oauth_init",
};

const OAUTH_CALLBACK_LIMIT: RateLimitConfig = {
  windowSeconds: 3600,
  maxRequests: 20,
  prefix: "oauth_cb",
};

export function buildRateLimitHeaders(
  result: RateLimitResult,
): Record<string, string> {
  return {
    "X-RateLimit-Limit": String(result.limit),
    "X-RateLimit-Remaining": String(result.remaining),
    "X-RateLimit-Reset": String(result.reset),
  };
}

export async function enforceBookingRateLimit(identifier: string): Promise<Record<string, string>> {
  if (!isRedisAvailable()) {
    return {
      "X-RateLimit-Limit": String(BOOKING_LIMIT.maxRequests),
      "X-RateLimit-Remaining": String(BOOKING_LIMIT.maxRequests),
      "X-RateLimit-Reset": String(Math.ceil(Date.now() / 1000) + BOOKING_LIMIT.windowSeconds),
    };
  }

  const limiter = createLimiter(BOOKING_LIMIT);
  const result = await limiter.limit(identifier);

  if (!result.success) {
    throw new RateLimitExceededError(
      `Too many booking requests. Try again in ${Math.ceil((result.reset - Date.now()) / 1000)} seconds.`,
    );
  }

  return buildRateLimitHeaders({
    allowed: true,
    limit: BOOKING_LIMIT.maxRequests,
    remaining: result.remaining,
    reset: result.reset,
  });
}

export async function enforceOAuthInitRateLimit(identifier: string): Promise<Record<string, string>> {
  if (!isRedisAvailable()) {
    return {
      "X-RateLimit-Limit": String(OAUTH_INIT_LIMIT.maxRequests),
      "X-RateLimit-Remaining": String(OAUTH_INIT_LIMIT.maxRequests),
      "X-RateLimit-Reset": String(Math.ceil(Date.now() / 1000) + OAUTH_INIT_LIMIT.windowSeconds),
    };
  }

  const limiter = createLimiter(OAUTH_INIT_LIMIT);
  const result = await limiter.limit(identifier);

  if (!result.success) {
    throw new RateLimitExceededError(
      `Too many OAuth requests. Try again later.`,
    );
  }

  return buildRateLimitHeaders({
    allowed: true,
    limit: OAUTH_INIT_LIMIT.maxRequests,
    remaining: result.remaining,
    reset: result.reset,
  });
}

export async function enforceOAuthCallbackRateLimit(identifier: string): Promise<Record<string, string>> {
  if (!isRedisAvailable()) {
    return {
      "X-RateLimit-Limit": String(OAUTH_CALLBACK_LIMIT.maxRequests),
      "X-RateLimit-Remaining": String(OAUTH_CALLBACK_LIMIT.maxRequests),
      "X-RateLimit-Reset": String(Math.ceil(Date.now() / 1000) + OAUTH_CALLBACK_LIMIT.windowSeconds),
    };
  }

  const limiter = createLimiter(OAUTH_CALLBACK_LIMIT);
  const result = await limiter.limit(identifier);

  if (!result.success) {
    throw new RateLimitExceededError(
      `Too many callback requests. Try again later.`,
    );
  }

  return buildRateLimitHeaders({
    allowed: true,
    limit: OAUTH_CALLBACK_LIMIT.maxRequests,
    remaining: result.remaining,
    reset: result.reset,
  });
}

export function extractClientIp(request: Request): string {
  return (
    request.headers.get("x-forwarded-for")?.split(",")[0]?.trim() ??
    request.headers.get("x-real-ip") ??
    "unknown"
  );
}
