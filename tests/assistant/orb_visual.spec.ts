import { expect, test } from "@playwright/test";
import { roleFromProject, roleReady } from "../support/nucleus";

/** NS-AI-ORB-001 — the animated Nucleus orb and the hands-free switch render in the assistant panel. */
test("NS-AI-ORB-001 assistant shows the animated nucleus orb and the hands-free switch", async ({ page }, testInfo) => {
  test.skip(roleFromProject(testInfo.project.name) !== "SUPERADMIN" || !roleReady("SUPERADMIN"), "runs as the super admin");
  test.setTimeout(150_000);
  // Headless Chromium has no speech service: keep hands-free listening off in this test.
  await page.addInitScript(() => { try { localStorage.setItem("nucleus_wake_word", "off"); } catch { /* storage unavailable */ } });
  await page.goto("/workspace", { waitUntil: "domcontentloaded" });
  await expect(page.getByText(/^admin · \d+/)).toBeVisible({ timeout: 90_000 });
  const beaconOrb = page.getByRole("button", { name: "Nucleus Volt Assistant", exact: true }).locator("svg circle animateMotion");
  await expect(beaconOrb.first(), "header orb has orbiting quarks").toBeAttached();
  await page.getByRole("button", { name: "Nucleus Volt Assistant", exact: true }).first().click();
  const panel = page.getByRole("dialog", { name: "Nucleus Volt Assistant" });
  await expect(panel).toBeVisible();
  await expect(panel.locator("svg circle animateMotion"), "panel orb has three quarks").toHaveCount(3);
  await expect(panel.getByRole("switch")).toBeVisible();
  await page.waitForTimeout(1200);
  await page.screenshot({ path: testInfo.outputPath("assistant-orb.png") });
});
