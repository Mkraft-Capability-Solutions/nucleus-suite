import { expect, test, type Page } from '@playwright/test';
import { mkdirSync } from 'node:fs';
import { join } from 'node:path';

/**
 * Leave report widget on the HR Operations Console (S2): vertical bars from GET /api/v1/leave/report, no horizontal
 * overflow at any breakpoint in any theme, and "Open detailed report" lands on the leave register (all requests).
 * Screenshots go to design/screens/leave-report/ for review.
 */

const SHOTS = join('design', 'screens', 'leave-report');
const WIDTHS = [1728, 1440, 1280, 1024, 800, 390, 360];

async function signIn(page: Page) {
  await page.goto('/login');
  await page.getByRole('textbox', { name: 'Work email' }).fill('superadmin@nucleus.com');
  await page.getByRole('textbox', { name: 'Password', exact: true }).fill(process.env.S_DEFAULT_PASSWORD ?? '');
  await page.getByRole('button', { name: 'Log in', exact: true }).click();
  await expect(page).toHaveURL(/\/workspace/, { timeout: 60_000 });
}

async function openHrOps(page: Page) {
  await page.getByRole('button', { name: 'Switch Dashboard Console', exact: true }).click();
  await page.getByRole('menu').getByRole('button', { name: /^S2\b/ }).click();
}

test('leave report renders real monthly bars, fits every breakpoint and theme, and opens the detailed register', async ({ page }) => {
  test.setTimeout(600_000);
  mkdirSync(SHOTS, { recursive: true });
  await page.setViewportSize({ width: 1440, height: 900 });
  const report = page.waitForResponse((r) => r.url().includes('/api/v1/leave/report') && r.request().method() === 'GET');
  await signIn(page);
  await openHrOps(page);
  const response = await report;
  expect(response.status()).toBe(200);
  const body = (await response.json()) as { data: { months: Array<{ month: string }>; totals: { requests: number } } };
  expect(body.data.months).toHaveLength(6);

  const card = page.getByRole('region', { name: 'Leave report' });
  await expect(card).toBeVisible();
  await card.scrollIntoViewIfNeeded();
  if (body.data.totals.requests > 0) {
    await expect(card.locator('canvas, svg').first()).toBeVisible();
    await expect(card.getByRole('button', { name: 'Export CSV' })).toBeEnabled();
  }

  await page.getByRole('button', { name: 'Choose theme' }).click();
  const themes = await page.getByRole('menuitemradio').allInnerTexts();
  await page.keyboard.press('Escape');
  expect(themes.length).toBeGreaterThan(0);

  for (const theme of themes.map((name) => name.trim()).filter(Boolean)) {
    await page.setViewportSize({ width: 1440, height: 900 });
    await page.getByRole('button', { name: 'Choose theme' }).click();
    await page.getByRole('menuitemradio', { name: theme }).click();
    for (const width of WIDTHS) {
      await page.setViewportSize({ width, height: width < 800 ? 844 : 900 });
      await card.scrollIntoViewIfNeeded();
      expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1), `${theme} @ ${width}`).toBe(true);
      const box = await card.boundingBox();
      expect(box && box.x >= 0 && box.x + box.width <= width + 1, `card inside viewport: ${theme} @ ${width}`).toBe(true);
      await card.screenshot({ path: join(SHOTS, `${theme.toLowerCase().replace(/[^a-z0-9]+/g, '-')}-${width}.png`) });
    }
  }

  await page.setViewportSize({ width: 1440, height: 900 });
  await card.getByRole('button', { name: 'Open detailed report' }).click();
  await expect(page.getByRole('tab', { name: /all requests/i })).toHaveAttribute('aria-selected', 'true');
  await page.screenshot({ path: join(SHOTS, 'detailed-register-1440.png'), fullPage: false });
});

test('header lists every organisation the user belongs to', async ({ page }) => {
  test.setTimeout(180_000);
  await page.setViewportSize({ width: 1440, height: 900 });
  await signIn(page);
  await page.getByRole('button', { name: /^Active company:/ }).click();
  const orgs = page.getByRole('listbox', { name: 'Organisations' }).getByRole('option');
  await expect(orgs).toHaveCount(4);
  mkdirSync(SHOTS, { recursive: true });
  await page.screenshot({ path: join('design', 'screens', 'organisation-switcher-1440.png') });
});

test('payslip register: period matches the run, amounts in currency format, PDF opens', async ({ page }) => {
  test.setTimeout(240_000);
  await page.setViewportSize({ width: 1440, height: 900 });
  await signIn(page);
  // The sidebar's address for Payslips: opening it directly must land on the Payslips register.
  await page.goto('/payroll/payslips');
  mkdirSync(join('design', 'screens', 'payslips'), { recursive: true });
  await page.waitForTimeout(4000);
  await page.screenshot({ path: join('design', 'screens', 'payslips', 'register-1440.png') });
  const table = page.locator('section, div').filter({ has: page.getByRole('heading', { name: 'Payslips', exact: true }) }).getByRole('table').first();
  await expect(table.getByRole('row').nth(1)).toBeVisible({ timeout: 60_000 });
  const firstRow = table.getByRole('row').nth(1);
  await expect(firstRow).not.toContainText('—');
  await expect(firstRow).toContainText('₹');
  await firstRow.click();
  await page.getByRole('button', { name: /Full details/i }).click();
  const dialog = page.getByRole('dialog');
  const period = (await dialog.getByText(/^\d{4}-\d{2}$/).first().innerText()).trim();
  await expect(dialog.getByText(new RegExp(`^${period} · `))).toBeVisible();
  const pdf = dialog.getByRole('link', { name: 'Open PDF' });
  await expect(pdf).toBeVisible();
  const href = await pdf.getAttribute('href');
  const response = await page.request.get(href ?? '');
  expect(response.status()).toBe(200);
  expect(response.headers()['content-type']).toContain('pdf');
  mkdirSync(join('design', 'screens', 'payslips'), { recursive: true });
  await page.screenshot({ path: join('design', 'screens', 'payslips', 'record-1440.png') });
});
