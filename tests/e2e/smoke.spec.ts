import { expect, test } from "@playwright/test";

test("login page renders with Google and email sign-in", async ({ page }) => {
  await page.goto("/login");
  await expect(page.getByRole("heading", { name: "Welcome back" })).toBeVisible();
  await expect(page.getByRole("button", { name: /Continue with Google/ })).toBeVisible();
  await expect(page.getByLabel("Email")).toBeVisible();
});

test("login form validates input on the client", async ({ page }) => {
  await page.goto("/login");
  await page.getByRole("button", { name: "Sign in" }).click();
  await expect(page.getByText("Enter a valid email")).toBeVisible();
});

test("register form checks password confirmation", async ({ page }) => {
  await page.goto("/register");
  await page.getByLabel("Full name").fill("Test User");
  await page.getByLabel("Email").fill("t@example.com");
  await page.getByLabel("Password", { exact: true }).fill("password123");
  await page.getByLabel("Confirm password").fill("different123");
  await page.getByRole("button", { name: "Create account" }).click();
  await expect(page.getByText("Passwords do not match")).toBeVisible();
});

test("protected pages redirect anonymous visitors to login", async ({ page }) => {
  await page.goto("/dashboard");
  await expect(page).toHaveURL(/\/login/);
  await page.goto("/meal-board");
  await expect(page).toHaveURL(/\/login/);
  await page.goto("/profile");
  await expect(page).toHaveURL(/\/login/);
});

test("APIs reject anonymous requests", async ({ request }) => {
  for (const path of [
    "/api/me",
    "/api/payments",
    "/api/payments/summary",
    "/api/members",
    "/api/fund",
    "/api/pool",
    "/api/meal-board",
    "/api/bazar/entries",
    "/api/guests/requests",
    "/api/statements",
    "/api/system/purge/preview",
    "/api/system/purge/backup?months=2026-08",
  ]) {
    const res = await request.get(path);
    expect(res.status(), path).toBe(401);
    const body = await res.json();
    expect(body.success).toBe(false);
    expect(body.error.code).toBe("UNAUTHENTICATED");
  }
  for (const path of ["/api/system/purge", "/api/system/purge/continue?jobId=507f1f77bcf86cd799439011"]) {
    const res = await request.post(path, { data: {} });
    expect(res.status(), path).toBe(401);
    const body = await res.json();
    expect(body.success).toBe(false);
    expect(body.error.code).toBe("UNAUTHENTICATED");
  }
});

test("mobile layout has no horizontal page scroll", async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  for (const path of ["/login", "/meal-board"]) {
    await page.goto(path);
    const overflow = await page.evaluate(() => document.documentElement.scrollWidth > document.documentElement.clientWidth);
    expect(overflow, path).toBe(false);
  }
});
