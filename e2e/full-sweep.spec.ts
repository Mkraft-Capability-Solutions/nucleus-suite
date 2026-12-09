/**
 * Full workspace sweep: for each role login, every navigation entry (domains, consoles, groups and items from
 * src/config/ui/navigation.catalog.json) at each width × theme. Per screen it records a screenshot and checks for:
 *   - horizontal overflow of the page or layout containers
 *   - console errors and failed same-origin API calls (status ≥ 400)
 *   - forbidden on-screen text: raw codes (DEP-/LOC-/SCR-), "HTTP <n>", "undefined", "NaN", "[object Object]"
 *     ("Not available" is allowed: it is the owner's honest missing-data state)
 *   - blank screens (no text in the workspace area)
 * Results go to test-results/full-sweep/report.json (+ screenshots). The spec fails when any check fails, so the
 * report is the defect list.
 *
 *   E2E_BASE_URL=http://localhost:9000 npx playwright test e2e/full-sweep.spec.ts --project=desktop
 *   SWEEP_ROLES=hradmin@nucleus.com,manager@nucleus.com SWEEP_WIDTHS=1440,390 SWEEP_THEMES=light,dark SWEEP_LIMIT=20 …
 *   SWEEP_IDS=dashboard,s7 (only these entries) · SWEEP_OUT=<dir> (report + screenshots elsewhere than test-results/full-sweep)
 *
 * Passwords come only from the environment (N_DEFAULT_PASSWORD for role logins), loaded by playwright.config.ts from
 * .env.local; nothing is printed or stored.
 */
import { expect, test, type Page } from '@playwright/test';
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';

type NavNode = { id?: string; label?: string; title?: string; [key: string]: unknown };

/** Every navigable id in the catalog, in catalog order, without duplicates. */
function navigationIds(): string[] {
  const catalog = JSON.parse(readFileSync('src/config/ui/navigation.catalog.json', 'utf8')) as unknown;
  const ids: string[] = [];
  const walk = (node: unknown) => {
    if (Array.isArray(node)) { node.forEach(walk); return; }
    if (!node || typeof node !== 'object') return;
    const entry = node as NavNode;
    if (typeof entry.id === 'string' && (entry.label || entry.title) && !ids.includes(entry.id)) ids.push(entry.id);
    Object.values(entry).forEach(walk);
  };
  walk(catalog);
  return ids;
}

const list = (name: string, fallback: string) => (process.env[name] || fallback).split(',').map((value) => value.trim()).filter(Boolean);
const ROLES = list('SWEEP_ROLES', 'hradmin@nucleus.com,manager@nucleus.com,employee@nucleus.com');
const WIDTHS = list('SWEEP_WIDTHS', '1440,390').map(Number);
const THEMES = list('SWEEP_THEMES', 'light,dark');
const LIMIT = Number(process.env.SWEEP_LIMIT || 0);
/** Optional subset of navigation ids (comma-separated) to re-check specific screens. */
const ONLY_IDS = list('SWEEP_IDS', '');
const OUT = process.env.SWEEP_OUT || 'test-results/full-sweep';
const FORBIDDEN_TEXT = /\b(DEP|LOC|SCR)-[A-Z0-9]{2,}\b|\bHTTP \d{3}\b|\bundefined\b|\bNaN\b|\[object Object\]/;

/**
 * SWEEP_MISSING=1 also lists every screen that shows a missing-data marker ("Not recorded", "Not available", "N/A",
 * or a cell holding only a dash), with the label next to it, as `missing-data` findings.
 */
const MISSING_TEXT = process.env.SWEEP_MISSING ? '(?:^|\\n)([^\\n]{0,60})\\n?(Not recorded|Not available|N/A|[-—–])(?=\\n|$)' : '';

// Never persist a typed password: no traces, videos or failure snapshots for this spec.
test.use({ trace: 'off', video: 'off', screenshot: 'off' });

type Finding = { role: string; width: number; theme: string; id: string; kind: string; detail: string };

async function signIn(page: Page, email: string) {
  await page.context().clearCookies();
  await page.goto('/login', { waitUntil: 'networkidle' });
  // Wait until the form is hydrated (React handles submit), so the click never falls back to a native submit.
  await page.waitForFunction(() => Boolean(document.querySelector('form:has(input[name=password])')) && document.readyState === 'complete');
  await page.locator('input[name=email]').fill(email);
  await page.locator('input[name=password]').fill(process.env.N_DEFAULT_PASSWORD ?? '');
  await page.locator('form:has(input[name=password]) button[type=submit]').click();
  try {
    // One retry when the workspace shell reports a transient load failure (its own Retry button).
    await expect(page.locator('[data-workspace-module], main [role=alert] + button').first()).toBeVisible({ timeout: 120_000 });
    if (!(await page.locator('[data-workspace-module]').count())) await page.locator('main [role=alert] + button').click();
    await expect(page.locator('[data-workspace-module]')).toBeVisible({ timeout: 120_000 });
  } catch (error) {
    // Clear the password before the failure is reported, so no error context can contain it.
    await page.locator('input[name=password]').fill('').catch(() => undefined);
    const shown = await page.locator('[role=alert], [id$=-error], p[class*=fieldError]').allInnerTexts().catch(() => []);
    throw new Error(`Sign-in as ${email} did not reach the workspace at ${page.url()}; messages: ${shown.join(' | ').slice(0, 200)}`, { cause: error });
  }
}

async function setTheme(page: Page, theme: string) {
  await page.evaluate((id) => {
    try { localStorage.setItem('nucleus_appearance_v2', id); } catch { /* ignore */ }
    window.dispatchEvent(new StorageEvent('storage', { key: 'nucleus_appearance_v2', newValue: id }));
  }, theme);
  await page.waitForTimeout(200);
}

async function inspect(page: Page): Promise<Array<{ kind: string; detail: string }>> {
  return page.evaluate(([forbiddenSource, missingSource]) => {
    const issues: Array<{ kind: string; detail: string }> = [];
    const root = document.querySelector('[data-workspace-module]') as HTMLElement | null;
    const doc = document.documentElement;
    if (doc.scrollWidth > window.innerWidth + 1) issues.push({ kind: 'page-horizontal-scroll', detail: `${doc.scrollWidth}px > ${window.innerWidth}px` });
    if (root) {
      for (const el of [root, ...Array.from(root.querySelectorAll<HTMLElement>('*'))]) {
        const style = getComputedStyle(el);
        if (!el.clientWidth || el.scrollWidth <= el.clientWidth + 3) continue;
        if (['auto', 'scroll'].includes(style.overflowX) || ['TABLE', 'TBODY', 'TR', 'THEAD', 'svg', 'SVG', 'CANVAS'].includes(el.tagName)) continue;
        if (style.textOverflow === 'ellipsis' || el.children.length === 0) continue;
        // Only in-flow children count: badges and popovers positioned absolute/fixed overlap on purpose.
        const box = el.getBoundingClientRect();
        const culprit = Array.from(el.children).map((child) => ({ child, rect: child.getBoundingClientRect(), pos: getComputedStyle(child).position }))
          .filter(({ pos, rect }) => pos !== 'absolute' && pos !== 'fixed' && rect.width > 0 && (rect.right > box.right + 3 || rect.left < box.left - 3))
          .sort((x, y) => y.rect.right - x.rect.right)[0];
        if (!culprit) continue;
        // What actually sticks out: the furthest descendant past the box that no nested scroll/clip container hides,
        // or a pseudo-element of the container itself (decorative layers are invisible to child rectangles).
        const edge = box.left + el.clientLeft + el.clientWidth - el.scrollLeft;
        const clipped = (node: Element) => { for (let up = node.parentElement; up && up !== el; up = up.parentElement) if (getComputedStyle(up).overflowX !== 'visible') return true; return false; };
        let origin: Element | null = null;
        let originRight = edge + 3;
        for (const node of Array.from(el.querySelectorAll('*'))) {
          const rect = node.getBoundingClientRect();
          if (rect.width > 0 && rect.right > originRight && !clipped(node)) { origin = node; originRight = rect.right; }
        }
        const pseudo = ['::before', '::after'].filter((name) => { const cs = getComputedStyle(el, name); return cs.content !== 'none' && parseFloat(cs.width) > el.clientWidth + 3; });
        const originText = (origin ? ` origin ${origin.tagName}.${String((origin as HTMLElement).className).slice(0, 60)} +${Math.round(originRight - edge)}px` : '')
          + (pseudo.length ? ` pseudo ${pseudo.join(',')}` : '') + (el.scrollLeft ? ` scrollLeft=${Math.round(el.scrollLeft)}` : '');
        issues.push({ kind: 'overflow', detail: `${el.tagName}.${String(el.className).slice(0, 50)} ${el.scrollWidth}>${el.clientWidth} by ${culprit.child.tagName}.${String((culprit.child as HTMLElement).className).slice(0, 50)} (${Math.round(culprit.rect.left)}..${Math.round(culprit.rect.right)})${originText}` });
        if (issues.length > 15) break;
      }
      const text = root.innerText || '';
      if (text.trim().length < 20) issues.push({ kind: 'blank-screen', detail: `${text.trim().length} chars` });
      const forbidden = new RegExp(forbiddenSource, 'g');
      const hits = [...new Set(text.match(forbidden) ?? [])].slice(0, 6);
      if (hits.length) issues.push({ kind: 'forbidden-text', detail: hits.join(' | ') });
      if (missingSource) {
        const found = [...text.matchAll(new RegExp(missingSource, 'g'))].map((match) => `${(match[1] ?? '').trim()} → ${match[2]}`);
        const distinct = [...new Set(found)];
        if (distinct.length) issues.push({ kind: 'missing-data', detail: `${distinct.length} markers: ${distinct.slice(0, 12).join(' | ')}`.slice(0, 600) });
      }
    } else {
      issues.push({ kind: 'no-workspace', detail: 'workspace root not rendered' });
    }
    return issues;
  }, [FORBIDDEN_TEXT.source, MISSING_TEXT] as const);
}

test('full workspace sweep: every navigation entry, role, width and theme', async ({ page }) => {
  test.setTimeout(6 * 60 * 60 * 1000);
  test.skip(!process.env.N_DEFAULT_PASSWORD, 'N_DEFAULT_PASSWORD is not set in .env.local');
  await page.emulateMedia({ reducedMotion: 'reduce' });
  // Headless Chromium has no on-device speech service and kills the renderer when the wake word asks for it,
  // so the sweep runs without the speech-recognition API (the assistant then shows its typed-input state).
  await page.addInitScript(() => {
    for (const name of ['SpeechRecognition', 'webkitSpeechRecognition']) Reflect.deleteProperty(window, name);
  });
  mkdirSync(OUT, { recursive: true });
  const ids = navigationIds().filter((id) => !ONLY_IDS.length || ONLY_IDS.includes(id)).slice(0, LIMIT || undefined);
  const findings: Finding[] = [];
  let current: { role: string; width: number; theme: string; id: string } = { role: '', width: 0, theme: '', id: '' };
  page.on('console', (message) => {
    if (message.type() === 'error') findings.push({ ...current, kind: 'console-error', detail: message.text().slice(0, 200) });
  });
  page.on('response', (response) => {
    const url = new URL(response.url());
    if (url.origin === new URL(page.url() || 'http://x').origin && url.pathname.startsWith('/api/') && response.status() >= 400) {
      findings.push({ ...current, kind: `api-${response.status()}`, detail: `${response.request().method()} ${url.pathname}` });
    }
  });

  let screens = 0;
  const writeReport = () => {
    const byKind = findings.reduce<Record<string, number>>((acc, finding) => { acc[finding.kind] = (acc[finding.kind] ?? 0) + 1; return acc; }, {});
    writeFileSync(`${OUT}/report.json`, JSON.stringify({ screens, roles: ROLES, widths: WIDTHS, themes: THEMES, entries: ids.length, byKind, findings }, null, 2));
  };
  for (const role of ROLES) {
    current = { role, width: 0, theme: '', id: 'sign-in' };
    await signIn(page, role);
    for (const width of WIDTHS) {
      await page.setViewportSize({ width, height: 900 });
      for (const theme of THEMES) {
        await setTheme(page, theme);
        for (const id of ids) {
          current = { role, width, theme, id };
          try {
            const before = page.url();
            await page.evaluate((target) => window.dispatchEvent(new CustomEvent('nucleus:navigate_tab', { detail: target })), id);
            await page.waitForLoadState('networkidle', { timeout: 30_000 }).catch(() => undefined);
            await page.waitForTimeout(400);
            if (new URL(page.url()).pathname !== new URL(before).pathname) findings.push({ ...current, kind: 'navigated-away', detail: `${new URL(before).pathname} -> ${new URL(page.url()).pathname}` });
            for (const issue of await inspect(page)) findings.push({ ...current, ...issue });
            const file = `${OUT}/${role.split('@')[0]}-${width}-${theme}-${id}.png`;
            await page.screenshot({ path: file, fullPage: false });
            screens += 1;
          } catch (error) {
            findings.push({ ...current, kind: 'entry-error', detail: String(error instanceof Error ? error.message : error).slice(0, 160) });
          }
          // Back to the workspace when an entry left it (route change, sign-out, crash), then carry on.
          if (!page.url().includes('/workspace') || !(await page.locator('[data-workspace-module]').count().catch(() => 0))) {
            await page.goto('/workspace', { waitUntil: 'domcontentloaded' }).catch(() => undefined);
            if (page.url().includes('/login')) await signIn(page, role);
            await page.locator('[data-workspace-module]').waitFor({ timeout: 120_000 }).catch(() => undefined);
          }
        }
        writeReport();
      }
    }
  }

  writeReport();
  expect(findings, `${findings.length} findings across ${screens} screens; see ${OUT}/report.json`).toEqual([]);
});
