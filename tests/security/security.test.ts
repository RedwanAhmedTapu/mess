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

vi.mock("@/services/pool", () => ({
  mealPoolSummary: async (month: string) => ({
    month,
    carryOverPoisha: 0,
    depositsPoisha: 100_000,
    bazarPoisha: 60_000,
    remainingPoisha: 40_000,
    totalPointsH: 2000,
    suggestedRate: 3000,
    series: [],
    deposits: [],
    approvedBazars: [],
    legacyBazarHistory: [],
  }),
}));

vi.mock("@/services/mealBoard", () => ({
  getMealBoard: async () => ({
    month: "2026-11",
    purged: false,
    today: "2026-11-29",
    planningOpen: false,
    nextMonth: "2026-12",
    days: [
      {
        date: "2026-11-29",
        status: "open" as const,
        points: { breakfast: 50, lunch: 100, dinner: 100 },
        meals: {
          breakfast: { on: [{ uid: "m1", name: "Member One" }], off: [], guests: [], guestCount: 0 },
          lunch: { on: [{ uid: "m1", name: "Member One" }], off: [], guests: [], guestCount: 0 },
          dinner: { on: [], off: [{ uid: "m1", name: "Member One" }], guests: [], guestCount: 0 },
        },
        totalMeals: 2,
        totalGuestMeals: 0,
        totalPointsH: 150,
      },
    ],
    totals: { breakfast: 1, lunch: 1, dinner: 0, guestMeals: 0, pointsH: 150 },
  }),
}));

vi.mock("@/services/bazar", () => ({
  listBazarEntries: async () => ({ items: [], total: 0, summary: { approvedTotalPoisha: 0, approvedCount: 0, pendingTotalPoisha: 0, pendingCount: 0, rejectedCount: 0, voidedCount: 0 } }),
  createBazarEntry: async () => ({ id: "507f1f77bcf86cd799439011", duplicate: false, status: "pending" }),
  updateBazarEntry: async () => ({}),
  deleteBazarEntry: async () => {},
  approveBazarEntry: async () => ({}),
  rejectBazarEntry: async () => ({}),
  voidBazarEntry: async () => ({}),
}));

vi.mock("@/services/guests", () => ({
  setGuestMeal: async () => ({ changed: true, count: 1 }),
  listGuestRequests: async () => [],
  createGuestRequest: async () => ({ id: "1" }),
  decideGuestRequest: async () => {},
}));

vi.mock("@/services/statement", () => ({
  getMonthlyStatement: async (month: string) => ({ month, finalized: false, purged: false, messName: "M", rows: [] }),
}));

vi.mock("@/services/payments", () => ({
  monthlyDepositMatrix: async () => ({ months: [], rows: [], columnTotals: {}, grandTotalPoisha: 0 }),
  createEntry: async () => ({ id: "1", duplicate: false }),
  listPayments: async () => ({ items: [], other: [], total: 0, totalDepositedPoisha: 0 }),
}));

vi.mock("@/services/users", () => ({
  getMemberProfile: async (uid: string) => ({ uid, name: "Member", status: "active", role: "member", customPoints: false }),
  updateMember: async () => {},
}));

import { route } from "@/lib/api";
import { can, PERMISSIONS, type Permission } from "@/lib/permissions";
import * as bazarEntriesRoute from "@/app/api/bazar/entries/route";
import * as bazarEntryIdRoute from "@/app/api/bazar/entries/[id]/route";
import * as guestsRoute from "@/app/api/guests/route";
import * as guestRequestsRoute from "@/app/api/guests/requests/route";
import * as memberByIdRoute from "@/app/api/members/[id]/route";
import * as paymentsSummaryRoute from "@/app/api/payments/summary/route";
import * as statementsRoute from "@/app/api/statements/route";
import * as statementExportRoute from "@/app/api/reports/statement/route";
import * as mealBoardRoute from "@/app/api/meal-board/route";
import * as poolRoute from "@/app/api/pool/route";
import * as purgePreviewRoute from "@/app/api/system/purge/preview/route";
import * as purgeBackupRoute from "@/app/api/system/purge/backup/route";
import * as purgeRoute from "@/app/api/system/purge/route";
import * as purgeContinueRoute from "@/app/api/system/purge/continue/route";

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

describe("/api/pool authorization", () => {
  it("rejects anonymous callers with 401", async () => {
    const res = await poolRoute.GET(Object.assign(new Request("http://localhost:3000/api/pool?month=2026-11", { headers: { host: "localhost:3000" } }), { nextUrl: new URL("http://localhost:3000/api/pool?month=2026-11") }) as unknown as NextRequest, RC);
    expect(res.status).toBe(401);
    expect((await res.json()).error.code).toBe("UNAUTHENTICATED");
  });

  it("allows verified members to read /api/pool and exposes no write handlers", async () => {
    state.user = { uid: "m1", email: "m@x.com", name: "M", status: "active", role: "member" };
    const res = await poolRoute.GET(Object.assign(new Request("http://localhost:3000/api/pool?month=2026-11", { headers: { host: "localhost:3000" } }), { nextUrl: new URL("http://localhost:3000/api/pool?month=2026-11") }) as unknown as NextRequest, RC);
    expect(res.status).toBe(200);
    const body = await res.json();
    expect(body.success).toBe(true);
    expect(body.data.remainingPoisha).toBe(40_000);
    expect((poolRoute as Record<string, unknown>).POST).toBeUndefined();
    expect((poolRoute as Record<string, unknown>).PUT).toBeUndefined();
    expect((poolRoute as Record<string, unknown>).PATCH).toBeUndefined();
    expect((poolRoute as Record<string, unknown>).DELETE).toBeUndefined();
  });
});

describe("/api/system/purge authorization & validation", () => {
  it("rejects anonymous callers with 401 on every purge endpoint", async () => {
    const r1 = await purgePreviewRoute.GET(req("GET"), RC);
    const r2 = await purgeBackupRoute.GET(Object.assign(new Request("http://localhost:3000/api/system/purge/backup?months=2026-08", { headers: { host: "localhost:3000" } }), { nextUrl: new URL("http://localhost:3000/api/system/purge/backup?months=2026-08") }) as unknown as NextRequest, RC);
    const r3 = await purgeRoute.POST(req("POST", { months: ["2026-08"], reason: "cleanup", confirmText: "DELETE 2026-08", backupToken: "x".repeat(20) }), RC);
    const r4 = await purgeContinueRoute.POST(Object.assign(new Request("http://localhost:3000/api/system/purge/continue?jobId=507f1f77bcf86cd799439011", { method: "POST", headers: { "content-type": "application/json", host: "localhost:3000" }, body: "{}" }), { nextUrl: new URL("http://localhost:3000/api/system/purge/continue?jobId=507f1f77bcf86cd799439011") }) as unknown as NextRequest, RC);
    for (const r of [r1, r2, r3, r4]) {
      expect(r.status).toBe(401);
      expect((await r.json()).error.code).toBe("UNAUTHENTICATED");
    }
  });

  it("blocks member and manager with 403 on every purge endpoint", async () => {
    for (const role of ["member", "manager"] as const) {
      state.user = { uid: "u1", email: "u@x.com", name: "U", status: "active", role };
      const r1 = await purgePreviewRoute.GET(req("GET"), RC);
      const r2 = await purgeBackupRoute.GET(Object.assign(new Request("http://localhost:3000/api/system/purge/backup?months=2026-08", { headers: { host: "localhost:3000" } }), { nextUrl: new URL("http://localhost:3000/api/system/purge/backup?months=2026-08") }) as unknown as NextRequest, RC);
      const r3 = await purgeRoute.POST(req("POST", { months: ["2026-08"], reason: "cleanup", confirmText: "DELETE 2026-08", backupToken: "x".repeat(20) }), RC);
      const r4 = await purgeContinueRoute.POST(Object.assign(new Request("http://localhost:3000/api/system/purge/continue?jobId=507f1f77bcf86cd799439011", { method: "POST", headers: { "content-type": "application/json", host: "localhost:3000" }, body: "{}" }), { nextUrl: new URL("http://localhost:3000/api/system/purge/continue?jobId=507f1f77bcf86cd799439011") }) as unknown as NextRequest, RC);
      for (const r of [r1, r2, r3, r4]) {
        expect(r.status).toBe(403);
        expect((await r.json()).error.code).toBe("FORBIDDEN");
      }
    }
  });
});

describe("/api/meal-board authorization & privacy", () => {
  it("rejects anonymous requests with 401", async () => {
    const res = await mealBoardRoute.GET(
      Object.assign(new Request("http://localhost:3000/api/meal-board?month=2026-11", { headers: { host: "localhost:3000" } }), {
        nextUrl: new URL("http://localhost:3000/api/meal-board?month=2026-11"),
      }) as unknown as NextRequest,
      RC
    );
    expect(res.status).toBe(401);
    expect((await res.json()).error.code).toBe("UNAUTHENTICATED");
  });

  it("allows verified members with 200 and exposes no email, phone, or balance fields", async () => {
    state.user = { uid: "m1", email: "m@x.com", name: "Member One", status: "active", role: "member" };
    const res = await mealBoardRoute.GET(
      Object.assign(new Request("http://localhost:3000/api/meal-board?month=2026-11", { headers: { host: "localhost:3000" } }), {
        nextUrl: new URL("http://localhost:3000/api/meal-board?month=2026-11"),
      }) as unknown as NextRequest,
      RC
    );
    expect(res.status).toBe(200);
    const body = await res.json();
    expect(body.success).toBe(true);
    expect(body.data.days).toHaveLength(1);
    const serialized = JSON.stringify(body.data);
    expect(serialized).not.toContain("email");
    expect(serialized).not.toContain("phone");
    expect(serialized).not.toContain("balance");
    expect(body.data.days[0].meals.breakfast.on).toEqual([{ uid: "m1", name: "Member One" }]);
  });
});

describe("Bazar entries, guests, profiles & statements authorization", () => {
  it("rejects anonymous callers with 401 across all new endpoints", async () => {
    const r1 = await bazarEntriesRoute.GET(req("GET"), RC);
    const r2 = await bazarEntriesRoute.POST(req("POST", { date: "2026-11-10", totalPoisha: 1000, clientRequestId: "12345678" }), RC);
    const r3 = await guestsRoute.POST(req("POST", { date: "2026-11-10", meal: "lunch", count: 1 }), RC);
    const r4 = await guestRequestsRoute.GET(req("GET"), RC);
    const r5 = await paymentsSummaryRoute.GET(req("GET"), RC);
    const r6 = await statementsRoute.GET(req("GET"), RC);
    const r7 = await memberByIdRoute.GET(req("GET"), { params: Promise.resolve({ id: "m1" }) });
    for (const r of [r1, r2, r3, r4, r5, r6, r7]) {
      expect(r.status).toBe(401);
    }
  });

  it("blocks members from approving/voiding bazar entries, opening other profiles/statements, or reading matrix/export", async () => {
    state.user = { uid: "m1", email: "m@x.com", name: "Member One", status: "active", role: "member" };
    const idParams = { params: Promise.resolve({ id: "507f1f77bcf86cd799439011" }) };

    const approveRes = await bazarEntryIdRoute.PATCH(req("PATCH", { action: "approve" }), idParams);
    const voidRes = await bazarEntryIdRoute.PATCH(req("PATCH", { action: "void", reason: "wrong" }), idParams);
    const otherProfileRes = await memberByIdRoute.GET(req("GET"), { params: Promise.resolve({ id: "m2" }) });
    const otherStmtRes = await statementsRoute.GET(
      Object.assign(new Request("http://localhost:3000/api/statements?month=2026-11&memberUid=m2", { headers: { host: "localhost:3000" } }), {
        nextUrl: new URL("http://localhost:3000/api/statements?month=2026-11&memberUid=m2"),
      }) as unknown as NextRequest,
      RC,
    );
    const matrixRes = await paymentsSummaryRoute.GET(req("GET"), RC);
    const exportRes = await statementExportRoute.GET(
      Object.assign(new Request("http://localhost:3000/api/reports/statement?month=2026-11", { headers: { host: "localhost:3000" } }), {
        nextUrl: new URL("http://localhost:3000/api/reports/statement?month=2026-11"),
      }) as unknown as NextRequest,
      RC,
    );

    for (const r of [approveRes, voidRes, otherProfileRes, otherStmtRes, matrixRes, exportRes]) {
      expect(r.status).toBe(403);
      expect((await r.json()).error.code).toBe("FORBIDDEN");
    }

    // Member CAN view own profile and own statement
    const ownProfile = await memberByIdRoute.GET(req("GET"), { params: Promise.resolve({ id: "m1" }) });
    const ownStmt = await statementsRoute.GET(
      Object.assign(new Request("http://localhost:3000/api/statements?month=2026-11", { headers: { host: "localhost:3000" } }), {
        nextUrl: new URL("http://localhost:3000/api/statements?month=2026-11"),
      }) as unknown as NextRequest,
      RC,
    );
    expect(ownProfile.status).toBe(200);
    expect(ownStmt.status).toBe(200);
  });
});
