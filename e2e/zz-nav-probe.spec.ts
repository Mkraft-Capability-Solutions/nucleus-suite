import { expect, test, type Page } from '@playwright/test';
import { existsSync, mkdirSync, writeFileSync } from 'node:fs';
const SHOTS = 'design/screens/workspace';
const slug = (v: string) => v.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '').slice(0, 60);
test.use({ channel: 'chrome', trace: 'off', video: 'off', screenshot: 'off', viewport: { width: 1440, height: 900 } });
const EMAIL = process.env.PROBE_EMAIL || 'admin@nucleusinfotech.com';
async function signIn(page: Page) {
  await page.goto('/login', { waitUntil: 'domcontentloaded' }); console.log('LOGIN PAGE');
  await page.waitForFunction(() => Boolean(document.querySelector('form:has(input[name=password])')) && document.readyState === 'complete');
  await page.locator('input[name=email]').fill(EMAIL);
  await page.locator('input[name=password]').fill(process.env.N_DEFAULT_PASSWORD ?? '');
  await page.locator('form:has(input[name=password]) button[type=submit]').click();
  for (let i = 0; i < 24 && !(await page.locator('[data-workspace-module]').count()); i++) await page.waitForTimeout(5000);
  await page.locator('input[name=password]').fill('').catch(() => undefined);
  console.log('URL', page.url(), (await page.locator('[role=alert]').allInnerTexts().catch(() => [])).join('|'));
  await page.screenshot({ path: '/private/tmp/claude-501/s/697634148518/scratchpad/after-login.png' });
  await expect(page.locator('[data-workspace-module]')).toBeVisible({ timeout: 120_000 });
}
test('nav probe', async ({ page }) => {
  test.setTimeout(60 * 60 * 1000);
  await signIn(page);
  const failed: string[] = [];
  page.on('response', (r) => { if (r.url().includes('/api/') && r.status() >= 400) failed.push(`${r.status()} ${new URL(r.url()).pathname}`); });
  const out: unknown[] = [];
  // search
  const search = page.locator('input[type=search]').first();
  await search.fill('leave'); await page.waitForTimeout(2500);
  out.push({ search: 'leave', results: await page.locator('#shell-search-results li').allInnerTexts().catch(() => []), failed: [...failed] });
  failed.length = 0; await search.fill('');
  const rail = page.locator('nav[data-module=shell-nav] button[aria-current], nav[data-module=shell-nav] li > button');
  const areas = await rail.allInnerTexts();
  const areaLabels = await rail.evaluateAll((els) => els.map((e) => e.getAttribute('aria-label') || (e as HTMLElement).innerText || ''));
  for (let a = 0; a < await rail.count(); a++) {
    await rail.nth(a).click(); await page.waitForTimeout(800);
    const panel = page.locator('aside[aria-label]').last();
    for (const head of await panel.locator('button[aria-expanded=false]').all()) await head.click().catch(() => undefined);
    const items = panel.locator('button[class*=item]:not([class*=group])');
    const n = await items.count();
    for (let i = 0; i < n; i++) {
      const label = (await items.nth(i).innerText().catch(() => '')).trim();
      failed.length = 0;
      await items.nth(i).click().catch(() => undefined);
      await page.waitForTimeout(2500);
      const info = await page.evaluate(() => {
        const root = document.querySelector('[data-workspace-module]') as HTMLElement | null;
        const h = root?.querySelector('h1,h2')?.textContent?.trim() ?? '';
        const crumb = document.querySelector('nav[aria-label*=readcrumb]')?.textContent?.trim() ?? '';
        const text = (root?.innerText ?? '').replace(/\s+/g, ' ');
        return { module: root?.getAttribute('data-workspace-module'), heading: h, crumb, rows: root?.querySelectorAll('tbody tr').length ?? 0, empty: /no (records|data)|nothing|not available|no .* yet/i.test(text) ? (text.match(/[^.]{0,40}(no (records|data)|nothing|not available|no [a-z ]+ yet)[^.]{0,30}/i)?.[0] ?? '') : '', len: text.length, url: location.pathname + location.search };
      });
      const shot = `${SHOTS}/${slug(areaLabels[a] || areas[a] || 'area')}--${slug(label)}-1440.png`;
      if (!existsSync(shot)) { mkdirSync(SHOTS, { recursive: true }); await page.screenshot({ path: shot, fullPage: true }).catch(() => undefined); }
      out.push({ area: areaLabels[a] || areas[a], item: label, ...info, failed: [...new Set(failed)] });
      writeFileSync(process.env.PROBE_OUT || 'test-results/nav-probe.json', JSON.stringify(out, null, 1));
      for (const head of await panel.locator('button[aria-expanded=false]').all()) await head.click().catch(() => undefined);
    }
  }
  writeFileSync(process.env.PROBE_OUT || 'test-results/nav-probe.json', JSON.stringify(out, null, 1));
});
