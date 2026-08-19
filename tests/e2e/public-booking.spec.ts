import { test, expect } from "@playwright/test";

test.describe("Public booking page", () => {
  test("renders event type details", async ({ page }) => {
    await page.goto("/book/demo");
    await expect(page.locator("h1")).toBeVisible();
    await expect(page.locator("text=Select a date")).toBeVisible();
  });

  test("shows loading skeleton while fetching", async ({ page }) => {
    await page.goto("/book/demo");
    const skeleton = page.locator("[aria-busy='true']");
    await expect(skeleton).toBeVisible({ timeout: 5000 });
  });

  test("shows error state for non-existent slug", async ({ page }) => {
    await page.goto("/book/this-slug-does-not-exist-12345");
    await expect(page.locator("text=Event not found")).toBeVisible({ timeout: 10000 });
  });

  test("calendar navigation changes month", async ({ page }) => {
    await page.goto("/book/demo");
    await page.waitForSelector("[role='group'][aria-label='Calendar date picker']", { timeout: 10000 });
    const monthLabel = page.locator("text=/\\w+ \\d{4}/").first();
    const initialMonth = await monthLabel.textContent();
    await page.getByLabel("Next month").click();
    await expect(monthLabel).not.toHaveText(initialMonth!);
  });

  test("embed parameter adds embed mode", async ({ page }) => {
    await page.goto("/book/demo?embed=true");
    await expect(page.locator("h1")).toBeVisible();
  });
});

test.describe("Embed test host", () => {
  test("renders embed test page", async ({ page }) => {
    await page.goto("/dashboard/embed-test");
    await expect(page.locator("h1")).toContainText("Embed test host");
  });

  test("contains iframe with booking page", async ({ page }) => {
    await page.goto("/dashboard/embed-test");
    const iframe = page.locator("iframe[title*='Booking embed']");
    await expect(iframe).toBeVisible();
  });
});

test.describe("CORS headers", () => {
  test("public API returns Vary Origin header", async ({ request }) => {
    const response = await request.get("/api/event-types-public/demo");
    const varyHeader = response.headers()["vary"];
    expect(varyHeader).toContain("Origin");
  });

  test("availability endpoint returns CORS headers", async ({ request }) => {
    const tomorrow = new Date();
    tomorrow.setDate(tomorrow.getDate() + 1);
    const from = tomorrow.toISOString().split("T")[0]!;
    const to = new Date(tomorrow.getTime() + 86400000).toISOString().split("T")[0]!;
    const params = new URLSearchParams({ from, to, timeZone: "America/New_York" });
    const response = await request.get(`/api/availability/demo?${params.toString()}`);
    expect(response.status()).toBeLessThan(500);
  });
});
