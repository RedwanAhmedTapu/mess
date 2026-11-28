import { NextResponse, type NextRequest } from "next/server";
import { ZodError, type ZodTypeAny, type z } from "zod";
import { getSessionUser, type SessionUser } from "@/lib/auth";
import { rateLimited } from "@/lib/rate-limit";
import type { Role } from "@/models/types";
import type { Actor } from "@/services/audit";

export class ApiError extends Error {
  constructor(
    public status: number,
    public code: string,
    message: string,
    public details?: unknown,
  ) {
    super(message);
  }
}

export interface Ctx {
  req: NextRequest;
  user: SessionUser;
  actor: Actor;
  params: Record<string, string>;
  query: URLSearchParams;
  ip?: string;
  body<S extends ZodTypeAny>(schema: S): Promise<z.infer<S>>;
}

export interface Result {
  data?: unknown;
  message?: string;
  status?: number;
}

interface Opts {
  /** "user" = any verified, active user. Role list = only those roles. */
  roles?: Role[];
  rate?: { limit: number; windowMs: number };
}

type RouteContext = { params: Promise<Record<string, string>> };

function sameOrigin(req: NextRequest): boolean {
  const origin = req.headers.get("origin");
  if (!origin) return true; // non-browser / same-origin fetches without Origin
  try {
    return new URL(origin).host === (req.headers.get("x-forwarded-host") ?? req.headers.get("host"));
  } catch {
    return false;
  }
}

export function route(opts: Opts, fn: (ctx: Ctx) => Promise<Result | Response>) {
  return async (req: NextRequest, rc: RouteContext): Promise<Response> => {
    try {
      if (req.method !== "GET" && req.method !== "HEAD") {
        if (!sameOrigin(req)) throw new ApiError(403, "BAD_ORIGIN", "Cross-origin request blocked");
        const ct = req.headers.get("content-type") ?? "";
        if (req.headers.get("content-length") !== "0" && !ct.includes("application/json") && req.method !== "DELETE") {
          throw new ApiError(415, "UNSUPPORTED_MEDIA_TYPE", "Content-Type must be application/json");
        }
      }
      const user = await getSessionUser();
      if (!user) throw new ApiError(401, "UNAUTHENTICATED", "Please sign in");
      if (user.status === "suspended" && user.role !== "root")
        throw new ApiError(403, "ACCOUNT_SUSPENDED", "Your account is suspended");
      if (opts.roles && !opts.roles.includes(user.role)) throw new ApiError(403, "FORBIDDEN", "You do not have permission");
      if (opts.rate && rateLimited(`${user.uid}:${req.method}:${req.nextUrl.pathname}`, opts.rate.limit, opts.rate.windowMs))
        throw new ApiError(429, "RATE_LIMITED", "Too many requests, slow down");

      const ip = req.headers.get("x-forwarded-for")?.split(",")[0]?.trim();
      const ctx: Ctx = {
        req,
        user,
        actor: { uid: user.uid, name: user.name, role: user.role, ip },
        params: rc ? await rc.params : {},
        query: req.nextUrl.searchParams,
        ip,
        async body(schema) {
          let raw: unknown;
          try {
            raw = await req.json();
          } catch {
            throw new ApiError(400, "INVALID_JSON", "Request body must be valid JSON");
          }
          return schema.parse(raw);
        },
      };
      const out = await fn(ctx);
      if (out instanceof Response) return out;
      return NextResponse.json(
        { success: true, message: out.message ?? "OK", data: out.data },
        { status: out.status ?? 200 },
      );
    } catch (e) {
      return errorResponse(e);
    }
  };
}

export function errorResponse(e: unknown): NextResponse {
  if (e instanceof ApiError)
    return NextResponse.json(
      { success: false, message: e.message, error: { code: e.code, details: e.details } },
      { status: e.status },
    );
  if (e instanceof ZodError)
    return NextResponse.json(
      {
        success: false,
        message: "Validation failed",
        error: { code: "VALIDATION_ERROR", details: e.issues.map((i) => ({ path: i.path.join("."), message: i.message })) },
      },
      { status: 400 },
    );
  // log only the error type: messages from drivers can contain connection strings or personal data
  console.error("[api] unhandled error", e instanceof Error ? e.name : "unknown");
  return NextResponse.json(
    { success: false, message: "Something went wrong", error: { code: "INTERNAL_ERROR" } },
    { status: 500 },
  );
}

/** Pagination helper shared by list endpoints. */
export function pageParams(q: URLSearchParams, max = 100): { skip: number; limit: number; page: number } {
  const page = Math.max(1, Number(q.get("page") ?? 1) || 1);
  const limit = Math.min(max, Math.max(1, Number(q.get("limit") ?? 25) || 25));
  return { skip: (page - 1) * limit, limit, page };
}
