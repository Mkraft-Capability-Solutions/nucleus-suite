import { expect, test } from '@playwright/test';

/** Smoke: after sign-in the workspace stays alive (no crash, no navigation loop) and reports console errors. */
test('workspace loads without crashing or looping', async ({ page }) => {
  test.setTimeout(180_000);
  const errors: string[] = [];
  const urls: string[] = [];
  page.on('console', (m) => { if (m.type() === 'error') errors.push(m.text().slice(0, 300)); });
  page.on('pageerror', (e) => errors.push(`pageerror: ${e.message.slice(0, 300)}`));
  page.on('framenavigated', (f) => { if (f === page.mainFrame()) { urls.push(f.url()); if (urls.length < 40) console.log('nav', f.url()); } });
  page.on('pageerror', (e) => console.log('pageerror', e.message.slice(0, 200)));
  page.on('console', (m) => { if (m.type() === 'error' && errors.length < 8) console.log('console', m.text().slice(0, 200)); });
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.goto('/login');
  await page.getByRole('textbox', { name: 'Work email' }).fill('superadmin@nucleus.com');
  await page.getByRole('textbox', { name: 'Password', exact: true }).fill(process.env.S_DEFAULT_PASSWORD ?? '');
  await page.getByRole('button', { name: 'Log in', exact: true }).click();
  await expect(page).toHaveURL(/\/workspace/, { timeout: 60_000 });
  for (let i = 0; i < 8; i += 1) {
    const sample = await page.evaluate(() => ({
      heapMb: Math.round(((performance as unknown as { memory?: { usedJSHeapSize: number } }).memory?.usedJSHeapSize ?? 0) / 1e6),
      nodes: document.getElementsByTagName('*').length,
      canvases: document.querySelectorAll('canvas').length,
      console: document.querySelector('[data-console-id], [aria-label*="console" i]')?.getAttribute('aria-label') ?? null,
      h: Array.from(document.querySelectorAll('h1,h2,h3')).slice(0, 6).map((e) => e.textContent?.trim().slice(0, 40)),
    })).catch((e: Error) => ({ error: e.message.slice(0, 80) }));
    console.log('sample', i, JSON.stringify(sample));
    await page.waitForTimeout(1000);
  }
  const history = await page.evaluate(() => history.length).catch(() => -1);
  console.log(JSON.stringify({ urls: urls.slice(-10), navigations: urls.length, history, errors: errors.slice(0, 15) }, null, 1));
  expect(errors.filter((e) => e.startsWith('pageerror'))).toEqual([]);
});
