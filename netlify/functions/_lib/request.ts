import type { ZodType } from "zod";
import { BadRequestError } from "./errors.ts";

export function getRequiredHeader(request: Request, name: string): string {
  const value = request.headers.get(name);
  if (!value) {
    throw new BadRequestError(`Missing required header: ${name}`);
  }
  return value;
}

export function getOptionalHeader(request: Request, name: string): string | undefined {
  return request.headers.get(name) ?? undefined;
}

export async function parseJsonBody<T>(request: Request, schema: ZodType<T>): Promise<T> {
  const contentType = request.headers.get("content-type") ?? "";
  if (!contentType.includes("application/json")) {
    throw new BadRequestError("Content-Type must be application/json.");
  }

  const text = await request.text();
  if (text.length > 65_536) {
    throw new BadRequestError("Request body is too large.");
  }

  let unknown: unknown;
  try {
    unknown = JSON.parse(text);
  } catch {
    throw new BadRequestError("Request body is not valid JSON.");
  }

  const result = schema.safeParse(unknown);
  if (!result.success) {
    const first = result.error.issues[0];
    const path = first?.path?.join(".") ?? "body";
    throw new BadRequestError(`${path}: ${first?.message ?? "Validation failed"}`);
  }

  return result.data;
}

export function parseSearchParams<T>(url: URL, schema: ZodType<T>): T {
  const params: Record<string, string> = {};
  for (const [key, value] of url.searchParams) {
    if (value !== undefined) {
      params[key] = value;
    }
  }

  const result = schema.safeParse(params);
  if (!result.success) {
    const first = result.error.issues[0];
    const path = first?.path?.join(".") ?? "query";
    throw new BadRequestError(`${path}: ${first?.message ?? "Validation failed"}`);
  }

  return result.data;
}

export function requirePathId(url: URL, index = 0): string {
  const segments = url.pathname.split("/").filter(Boolean);
  const id = segments[index];
  if (!id) {
    throw new BadRequestError("Missing required path identifier.");
  }
  return id;
}
