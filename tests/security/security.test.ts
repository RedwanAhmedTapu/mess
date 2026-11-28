import { beforeEach, describe, expect, it, vi } from "vitest";
import type { NextRequest } from "next/server";

const state: { user: null | { uid: string; email: string; name: string; status: string; role: string } } = { user: null };

vi.mock("@/lib/auth", async () => {
  const actual = await vi.importActual<typeof import("@/lib/auth")>("@/lib/auth").catch(() => null);
  return { ...(actual ?? {}), getSessionUser: async () => state.user };
});
vi.mock("@/lib/env", () => ({
  env: () => ({ ROOT_ADMIN_UID: "root-uid", ROOT_ADMIN_EMAIL: "root@example.com" }),
}));

import { route } from "@/lib/api";
import { can, PERMISSIONS, type Permission } from "@/lib/permissions";

function req(method = "POST", body: unknown = {}, headers: Record<string, string> = {}): NextRequest {
  const url = "http://localhost:3000/api/test";
  const r = new Request(url, { method, headers: { "content-type": "application/json", host: "localhost:3000", ...headers }, body: method === "GET" ? undefined : JSON.stringify(body) });
  return Object.assign(r, { nextUrl: new URL(url) }) as unknown as NextRequest;
}

const RC = { params: Promise.resolve({}) };
const staffOnly = route({ roles: ["root", "manager"] }, async () => ({ data: "ok" }));
const anyUser = route({}, async (ctx) => ({ data: { uid: ctx.user.uid } }));

beforeEach(() => {
  state.user = null;
});

describe("API guard", () => {
  it("rejects unauthenticated / unverified requests with 401", async () => {
    const res = await anyUser(req("GET"), RC);
    expect(res.status).toBe(401);
    expect((await res.json()).error.code).toBe("UNAUTHENTICATED");
  });

  it("members cannot reach manager-only operations (403)", async () => {
    state.user = { uid: "m1", email: "m@x.com", name: "M", status: "active", role: "member" };
    const res = await staffOnly(req(), RC);
    expect(res.status).toBe(403);
  });

  it("manager and root are allowed", async () => {
    for (const role of ["manager", "root"]) {
      state.user = { uid: "u", email: "m@x.com", name: "M", status: "active", role };
      expect((await staffOnly(req(), RC)).status).toBe(200);
    }
  });

  it("suspended members are blocked", async () => {
    state.user = { uid: "m1", email: "m@x.com", name: "M", status: "suspended", role: "member" };
    expect((await anyUser(req("GET"), RC)).status).toBe(403);
  });

  it("blocks cross-origin state-changing requests (CSRF)", async () => {
    state.user = { uid: "m1", email: "m@x.com", name: "M", status: "active", role: "member" };
    const res = await anyUser(req("POST", {}, { origin: "https://evil.example" }), RC);
    expect(res.status).toBe(403);
    expect((await res.json()).error.code).toBe("BAD_ORIGIN");
  });

  it("rejects non-JSON content types on writes", async () => {
    state.user = { uid: "m1", email: "m@x.com", name: "M", status: "active", role: "member" };
    const res = await anyUser(req("POST", {}, { "content-type": "text/plain" }), RC);
    expect(res.status).toBe(415);
  });

  it("never leaks internal errors", async () => {
    state.user = { uid: "m1", email: "m@x.com", name: "M", status: "active", role: "member" };
    const boom = route({}, async () => {
      throw new Error("mongodb://user:secret@host failed");
    });
    const res = await boom(req("GET"), RC);
    const text = JSON.stringify(await res.json());
    expect(res.status).toBe(500);
    expect(text).not.toContain("secret");
  });

  it("rate limits repeated calls", async () => {
    state.user = { uid: "rl", email: "m@x.com", name: "M", status: "active", role: "member" };
    const limited = route({ rate: { limit: 2, windowMs: 60_000 } }, async () => ({ data: 1 }));
    expect((await limited(req("GET"), RC)).status).toBe(200);
    expect((await limited(req("GET"), RC)).status).toBe(200);
    expect((await limited(req("GET"), RC)).status).toBe(429);
  });

  it("validates bodies with zod and reports 400", async () => {
    state.user = { uid: "m1", email: "m@x.com", name: "M", status: "active", role: "member" };
    const { z } = await import("zod");
    const r = route({}, async (ctx) => ({ data: await ctx.body(z.object({ n: z.number() })) }));
    const res = await r(req("POST", { n: "x" }), RC);
    expect(res.status).toBe(400);
    expect((await res.json()).error.code).toBe("VALIDATION_ERROR");
  });
});

describe("permission matrix", () => {
  const staffPerms = Object.keys(PERMISSIONS) as Permission[];
  it("members have no privileged permissions", () => {
    for (const p of staffPerms) expect(can("member", p)).toBe(false);
  });
  it("only root can appoint a manager", () => {
    expect(can("root", "manager.appoint")).toBe(true);
    expect(can("manager", "manager.appoint")).toBe(false);
  });
  it("manager can run day-to-day operations", () => {
    for (const p of staffPerms.filter((x) => x !== "manager.appoint")) expect(can("manager", p)).toBe(true);
  });
});

describe("role derivation (server-side only)", () => {
  it("only the configured root uid (+email) is root; manager comes from settings", async () => {
    const { deriveRole } = await import("@/lib/auth");
    expect(deriveRole("root-uid", "root@example.com", null)).toBe("root");
    expect(deriveRole("root-uid", "other@example.com", null)).toBe("member");
    expect(deriveRole("m1", "m@x.com", "m1")).toBe("manager");
    expect(deriveRole("m2", "m@x.com", "m1")).toBe("member");
    // a manager can never be turned into root by settings
    expect(deriveRole("m1", "m@x.com", "root-uid")).toBe("member");
  });
});
