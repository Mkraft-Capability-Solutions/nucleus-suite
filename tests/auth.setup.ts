import fs from "node:fs";
import { expect, request as playwrightRequest, test as setup } from "@playwright/test";
import { AUTH_DIR, BASE_URL, ROLES, authFile, authOkFile, credentials, runId } from "./support/nucleus";

fs.mkdirSync(AUTH_DIR, { recursive: true });

for (const role of ROLES) {
  setup(`NS-AUTH-${role} sign in`, async () => {
    fs.rmSync(authOkFile(role), { force: true });
    const creds = credentials(role);
    setup.skip(!creds, `NUCLEUS_USER_${role}_EMAIL / NUCLEUS_USER_${role}_PASSWORD not set`);
    if (!creds) return;
    const context = await playwrightRequest.newContext({ baseURL: BASE_URL });
    try {
      const response = await context.post("/api/auth/login", {
        data: { email: creds.email, password: creds.password },
        headers: { Origin: BASE_URL, "Content-Type": "application/json" },
        failOnStatusCode: false,
      });
      expect(response.status(), `login for ${role}`).toBe(200);
      const body = (await response.json()) as { user?: { tenantId?: string | null; role?: string } };
      expect(body.user, `login body for ${role}`).toBeTruthy();
      await context.storageState({ path: authFile(role) });
      fs.writeFileSync(authOkFile(role), JSON.stringify({ persona: body.user?.role ?? null, at: new Date().toISOString() }));
    } finally {
      await context.dispose();
    }
  });
}

setup("NS-AUTH-RUNID allocate run id", async () => {
  expect(runId()).toMatch(/^[A-Za-z0-9_-]+$/);
});
