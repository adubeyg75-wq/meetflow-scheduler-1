export type ApiErrorCode =
  | "INVALID_INPUT"
  | "UNAUTHORIZED"
  | "FORBIDDEN"
  | "NOT_FOUND"
  | "SLOT_CONFLICT"
  | "IDEMPOTENCY_MISMATCH"
  | "SLOT_EXPIRED"
  | "CALENDAR_REAUTH_REQUIRED"
  | "RATE_LIMITED"
  | "CALENDAR_UNAVAILABLE"
  | "SERVICE_UNAVAILABLE";

export class ApiError extends Error {
  readonly statusCode: number;
  readonly code: ApiErrorCode;

  constructor(statusCode: number, code: ApiErrorCode, message: string) {
    super(message);
    this.name = "ApiError";
    this.statusCode = statusCode;
    this.code = code;
  }
}

export class BadRequestError extends ApiError {
  constructor(message = "Invalid request.") {
    super(400, "INVALID_INPUT", message);
    this.name = "BadRequestError";
  }
}

export class UnauthorizedError extends ApiError {
  constructor(message = "Authentication required.") {
    super(401, "UNAUTHORIZED", message);
    this.name = "UnauthorizedError";
  }
}

export class ForbiddenError extends ApiError {
  constructor(message = "You do not have access to this resource.") {
    super(403, "FORBIDDEN", message);
    this.name = "ForbiddenError";
  }
}

export class NotFoundError extends ApiError {
  constructor(message = "The requested resource was not found.") {
    super(404, "NOT_FOUND", message);
    this.name = "NotFoundError";
  }
}

export class RateLimitExceededError extends ApiError {
  constructor(message = "Too many requests. Please try again later.") {
    super(429, "RATE_LIMITED", message);
    this.name = "RateLimitExceededError";
  }
}

export function toErrorResponse(error: unknown, requestId: string): Response {
  if (error instanceof ApiError) {
    return Response.json(
      { error: { code: error.code, message: error.message, requestId } },
      { status: error.statusCode },
    );
  }

  console.error("[unhandled]", error);

  return Response.json(
    {
      error: {
        code: "SERVICE_UNAVAILABLE" as const,
        message: "An unexpected error occurred.",
        requestId,
      },
    },
    { status: 500 },
  );
}
