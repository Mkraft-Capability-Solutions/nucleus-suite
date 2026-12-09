import fs from "node:fs";
import path from "node:path";
import { defineConfig, devices } from "@playwright/test";
import { AUTH_DIR, BASE_URL, ROLES, authFile } from "./tests/support/nucleus";

// Every role project needs a storageState file at load time; auth.setup.ts overwrites it with a real session.
fs.mkdirSync(AUTH_DIR, { recursive: true });
for (const role of ROLES) {
  if (!fs.existsSync(authFile(role))) fs.writeFileSync(authFile(role), JSON.stringify({ cookies: [], origins: [] }));
}

/** Specs that write tenant data or need import/export rights run only as the HR admin. */
const HR_ONLY = [/08_seed_via_app\.spec\.ts/, /11_bulk_ops\.spec\.ts/];

export default defineConfig({
  testDir: "tests",
  timeout: 120_000,
  expect: { timeout: 20_000 },
  workers: 1,
  fullyParallel: false,
  outputDir: path.join("reports", "artifacts"),
  reporter: [
    ["list"],
    // One results file per suite run (NUCLEUS_RESULTS_NAME), so runs never overwrite each other.
    ["json", { outputFile: path.join("reports", process.env.NUCLEUS_RESULTS_NAME ?? "NUCLEUS_SUITE_results.json") }],
    ["html", { outputFolder: path.join("reports", "html"), open: "never" }],
  ],
  use: {
    baseURL: BASE_URL,
    screenshot: "on",
    trace: "retain-on-failure",
    extraHTTPHeaders: { Origin: BASE_URL },
  },
  projects: [
    { name: "setup", testMatch: /auth\.setup\.ts/ },
    ...ROLES.map((role) => ({
      name: role.toLowerCase(),
      dependencies: ["setup"],
      testMatch: /\.spec\.ts$/,
      testIgnore: role === "HRADMIN" ? [] : HR_ONLY,
      // UI tests are generated per role; a project runs only its own NS-UI-<ROLE>- titles.
      grep: new RegExp(`NS-UI-${role}-|^(?!.*NS-UI-)`),
      use: { ...devices["Desktop Chrome"], storageState: authFile(role) },
    })),
  ],
});
