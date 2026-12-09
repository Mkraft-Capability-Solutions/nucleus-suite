import { expect, test } from "@playwright/test";
import { roleFromProject, roleReady } from "../support/nucleus";

/**
 * NS-AI-LEAVE-001 — "Apply casual leave for Rahul Gaikwad tomorrow" through the Nucleus Volt Assistant.
 * Exercises the same path voice uses after speech recognition (model tool call → proposeDraft →
 * NAVIGATE_AND_FILL + confirmation card). Live Gemini call; the draft is cancelled, nothing is written.
 */
test("NS-AI-LEAVE-001 assistant drafts casual leave for Rahul Gaikwad and opens Leave Requests", async ({ page }, testInfo) => {
  test.skip(roleFromProject(testInfo.project.name) !== "SUPERADMIN" || !roleReady("SUPERADMIN"), "runs as the super admin (MKraft tenant)");
  test.setTimeout(180_000);
  const tomorrow = new Date(Date.now() + 86_400_000 + 5.5 * 3_600_000).toISOString().slice(0, 10);

  // Headless Chromium has no speech service: keep hands-free listening off in this test.
  await page.addInitScript(() => { try { localStorage.setItem("nucleus_wake_word", "off"); } catch { /* storage unavailable */ } });
  await page.goto("/workspace", { waitUntil: "domcontentloaded" });
  await page.waitForLoadState("load");
  await expect(page.getByText("Loading companies…")).toHaveCount(0, { timeout: 60_000 });
  await expect(page.getByText(/^admin · \d+/), "super admin persona loaded").toBeVisible({ timeout: 60_000 });
  await page.getByRole("button", { name: "Nucleus Volt Assistant", exact: true }).first().click();
  const panel = page.getByRole("dialog", { name: "Nucleus Volt Assistant" });
  await expect(panel).toBeVisible({ timeout: 30_000 });

  const input = panel.locator("form input, form textarea").first();
  await input.fill(`Apply casual leave for Rahul Gaikwad for tomorrow (${tomorrow}), reason: family function`);
  await input.press("Enter");

  // The model may first resolve the employee, then call apply_leave; allow for the round trips.
  const card = page.getByRole("region", { name: "Action waiting for your confirmation" }).or(page.locator('section[aria-label="Action waiting for your confirmation"]')).first();
  await expect(card, "confirmation card appears").toBeVisible({ timeout: 120_000 });
  await page.screenshot({ path: testInfo.outputPath("leave-draft-card.png"), fullPage: true });

  const text = await card.innerText();
  expect(text, "leave type").toContain("CL");
  expect(text, "start date").toContain(tomorrow);
  await expect(card.getByText("Rahul Gaikwad (E1044)"), "employee shown by name and code").toBeVisible({ timeout: 20_000 });
  expect(text, "nothing submitted yet").toMatch(/Nothing has been submitted/);

  // The owning screen is open behind the panel.
  await expect(page.getByText("Leave Requests").first(), "leave page opened").toBeVisible({ timeout: 30_000 });

  // Cancel: the test must not write to the database.
  await card.getByRole("button", { name: "Cancel" }).click();
  await expect(page.getByText("Cancelled. Nothing was written.")).toBeVisible();
});
