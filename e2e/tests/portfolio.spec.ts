import { test, expect } from '@playwright/test';
import AxeBuilder from '@axe-core/playwright';

test('software and research have equal space and visible descriptions', async ({ page }, testInfo) => {
  expect((await page.goto('/'))?.status()).toBe(200);
  const selected = page.locator('.selected-work');
  await expect(selected.locator('.selected-group')).toHaveCount(2);
  for (const name of ['Software', 'Research']) {
    const group = selected.getByRole('region', { name, exact: true });
    await expect(group.locator('article')).toHaveCount(3);
    await expect(group.locator('article p').first()).toBeVisible();
  }
  const [software, research] = await selected.locator('.selected-group').evaluateAll((els) => els.map((e) => e.getBoundingClientRect().width));
  expect(Math.abs(software - research)).toBeLessThan(2);
  await expect(selected.getByRole('link', { name: 'teadata', exact: true })).toHaveAttribute('href', '/work/dev/teadata');
  await expect(page.getByRole('region', { name: 'Data for Public Education', exact: true })).toBeVisible();
  await expect(page.locator('nav[aria-label="Main navigation"]')).not.toContainText('Articles');
  for (const colorScheme of ['light', 'dark'] as const) {
    await page.emulateMedia({ colorScheme });
    await testInfo.attach(`homepage-${colorScheme}`, {
      body: await page.screenshot({ fullPage: true, animations: 'disabled' }), contentType: 'image/png',
    });
  }
});

test('legislative work is visible before the software and research collections', async ({ page, request }) => {
  await page.goto('/');
  const policy = page.getByRole('region', { name: 'Legislative & policy work' });
  await expect(policy.getByRole('heading')).toBeVisible();
  await expect(policy.getByRole('link', { name: 'Legislative résumé' })).toHaveAttribute('href', '/resume');
  expect(await page.locator('.policy-intro + .selected-work').count()).toBe(1);
  for (const link of await policy.getByRole('link').all()) {
    expect((await request.get((await link.getAttribute('href'))!)).status()).toBe(200);
    expect(await link.evaluate((element) => element.getBoundingClientRect().height)).toBeGreaterThanOrEqual(44);
  }
});

test('filters survive links, reloads, and browser history', async ({ page }) => {
  await page.goto('/?focus=research#work');
  await expect(page.locator('html')).toHaveCSS('scroll-behavior', 'auto');
  await expect(page.locator('.work-index')).toHaveAttribute('data-filter', 'research');
  await expect(page.locator('.work-index [data-collection="policy"]')).toBeVisible();
  await expect(page.locator('.work-index [data-collection="dev"]')).toHaveCount(0);
  await page.locator('astro-island[component-export="default"]').first().waitFor();
  await page.waitForFunction(() => !document.querySelector('astro-island[ssr]'));
  const nav = page.getByRole('navigation', { name: 'Filter work' });
  await nav.getByRole('link', { name: 'Software', exact: true }).click();
  await expect(page).toHaveURL(/focus=software/);
  await expect(page.locator('.work-index [data-collection="policy"]')).toHaveCount(0);
  await page.goBack();
  await expect(page.locator('.work-index')).toHaveAttribute('data-filter', 'research');
  await page.goForward();
  await expect(page.locator('.work-index')).toHaveAttribute('data-filter', 'software');
  await page.reload();
  await expect(page.locator('.work-index')).toHaveAttribute('data-filter', 'software');
  await nav.getByRole('link', { name: 'All work', exact: true }).click();
  await expect(page.locator('.work-index [data-collection="dev"]')).toBeVisible();
  await expect(page.locator('.work-index [data-collection="policy"]')).toBeVisible();
});

test('audience links and About work without JavaScript', async ({ browser, baseURL }) => {
  const context = await browser.newContext({ javaScriptEnabled: false, baseURL });
  const page = await context.newPage();
  await page.goto('/?focus=software#work');
  await expect(page.locator('.work-index [data-collection="dev"]')).toBeVisible();
  await expect(page.locator('.work-index [data-collection="policy"]')).toHaveCount(0);
  // Use native keyboard activation: disabled JS prevents frame-based click waiting.
  const research = page.getByRole('navigation', { name: 'Filter work' }).getByRole('link', { name: 'Research', exact: true });
  await research.focus();
  await page.keyboard.press('Enter');
  await expect(page).toHaveURL(/focus=research/);
  await expect(page.locator('.work-index [data-collection="policy"]')).toBeVisible();
  await page.goto('/?focus=writing#work');
  await expect(page.locator('.work-index [data-collection="writing"] .compact-item')).toHaveCount(2);
  await expect(page.locator('.work-index a[href*="web.archive.org"]')).toHaveCount(2);
  expect((await page.goto('/about'))?.status()).toBe(200);
  await expect(page.locator('#about-body')).toContainText('full-stack engineer');
  await expect(page.locator('#about-body')).toBeVisible();
  await context.close();
});

test('writing lists published Texas AFT articles and hides the Action Pages article', async ({ page, request }) => {
  await page.goto('/');
  await page.waitForFunction(() => !document.querySelector('astro-island[ssr]'));
  await page.getByRole('navigation', { name: 'Filter work' }).getByRole('link', { name: 'Writing', exact: true }).click();
  const writing = page.locator('.work-index [data-collection="writing"]');
  await expect(writing.getByRole('link', { name: /^The Lost Decade \(and a Half\)\s+2024$/ })).toHaveAttribute('href', /web\.archive\.org\/web\/\d+\/https:\/\/www\.texasaft\.org\/lost-decade-and-a-half\//);
  await expect(writing.getByRole('link', { name: /The Growing Financial Strain/ })).toHaveAttribute('href', /web\.archive\.org.*the-growing-financial-strain/);
  await expect(writing).not.toContainText('Action Pages');
  for (const path of ['/', '/action-pages', '/rss.xml', '/sitemap.xml', '/sitemap-writing.xml']) {
    const response = await request.get(path);
    expect(response.status()).toBe(200);
    expect(await response.text()).not.toContain('building-action-network-on-cloudflare');
  }
  expect((await request.get('/work/writing/building-action-network-on-cloudflare')).status()).toBe(404);
  expect((await request.get('/action-pages')).status()).toBe(200);
});

test('general resume and contact are reachable, while software remains unlinked', async ({ page, request }) => {
  await page.goto('/');
  const nav = page.getByRole('navigation', { name: 'Resumes and contact' });
  await expect(nav.locator('a[href="/resume/software"]')).toHaveCount(0);
  await nav.getByRole('link', { name: 'Resume', exact: true }).click();
  await expect(page).toHaveURL(/\/resume$/);
  await expect(page.getByRole('heading', { name: 'Experience', exact: true })).toBeVisible();
  const href = await page.getByRole('link', { name: 'Download PDF' }).getAttribute('href');
  const pdf = await request.get(href!);
  expect(pdf.status()).toBe(200);
  expect((await pdf.body()).subarray(0, 5).toString()).toBe('%PDF-');
  expect((await request.get('/resume/software')).status()).toBe(200);
  await page.goto('/');
  await page.getByRole('navigation', { name: 'Resumes and contact' }).getByRole('link', { name: 'Get in touch' }).click();
  await expect(page.getByLabel('Email', { exact: true })).toBeVisible();
  await expect(page.getByRole('link', { name: 'contact@adpena.com' })).toBeVisible();
});

test('public pages exclude unpublished work and do not overflow', async ({ page, request }) => {
  for (const path of ['/', '/about', '/resume/software', '/resume/research', '/work/dev/teadata', '/work/dev/comma-lab', '/work/policy/the-lost-decade-and-a-half', '/work/policy/facing-facts']) {
    expect((await page.goto(path))?.status()).toBe(200);
    await expect(page.locator('main')).toBeVisible();
    await expect(page.locator('a[href*="working-but-uncovered"]')).toHaveCount(0);
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1)).toBe(true);
  }
  for (const path of ['/rss.xml', '/sitemap.xml', '/sitemap-dev.xml', '/sitemap-policy.xml']) {
    const response = await request.get(path);
    expect(response.status()).toBe(200);
    expect(await response.text()).not.toContain('working-but-uncovered');
  }
  expect((await request.get('/work/dev/working-but-uncovered')).status()).toBe(404);
});

test('portfolio pages have no serious accessibility violations', async ({ page }) => {
  test.setTimeout(60000);
  for (const path of ['/', '/about', '/resume/software', '/contact', '/work/dev/teadata', '/work/dev/molt', '/work/dev/comma-lab', '/work/policy/the-lost-decade-and-a-half', '/work/policy/facing-facts', '/work/policy/fiscal-impact-of-charter-school-expansion']) {
    expect((await page.goto(path))?.status()).toBe(200);
    await expect(page.locator('main')).toBeVisible();
    // The preserved original table is sandboxed against script injection.
    // Audit its standalone document separately below.
    const result = await new AxeBuilder({ page }).exclude('.original-table-frame').withTags(['wcag2a', 'wcag2aa', 'wcag21aa']).analyze();
    expect(result.violations.filter((v) => ['critical', 'serious'].includes(v.impact || '')), path).toEqual([]);
  }
  await page.goto('/portfolio/lost-decade-2024-tables.html');
  const original = await new AxeBuilder({ page }).withTags(['wcag2a', 'wcag2aa', 'wcag21aa']).analyze();
  expect(original.violations.filter((v) => ['critical', 'serious'].includes(v.impact || '')).map((v) => ({ id: v.id, nodes: v.nodes.length, examples: v.nodes.slice(0, 2) }))).toEqual([]);
});

test('skip link reaches main content by keyboard', async ({ page, browserName }) => {
  await page.goto('/');
  // Safari uses Option-Tab to include links in keyboard navigation.
  await page.keyboard.press(browserName === 'webkit' ? 'Alt+Tab' : 'Tab');
  await expect(page.getByRole('link', { name: 'Skip to content' })).toBeFocused();
  await page.keyboard.press('Enter');
  await expect(page).toHaveURL(/#main-content$/);
});

test('EmDash plugin routes retain JSON errors and serve scripts through site assets', async ({ request }) => {
  const missing = await request.get('/_emdash/api/plugins/action-pages/page?slug=missing-upgrade-check');
  expect(missing.status()).toBe(404);
  expect(await missing.json()).toMatchObject({ error: { code: 'NOT_FOUND' } });
  expect((await request.get('/_emdash/api/plugins/action-pages/embed')).status()).toBe(400);
  for (const route of ['embed?slug=demo', 'web-component.js']) {
    const script = await request.get(`/_emdash/api/plugins/action-pages/${route}`);
    expect(script.status()).toBe(200);
    expect(script.headers()['content-type']).toContain('application/javascript');
    expect(script.url()).toContain('/api/action/');
  }
  expect((await request.get('/_emdash/api/plugins/action-pages/stats')).status()).toBe(401);
});

test('resume pages share reviewed chronology and separate view and download actions', async ({ page, request }) => {
  for (const focus of ['software', 'research']) {
    await page.goto(`/resume/${focus}`);
    await expect(page.getByRole('heading', { name: 'Legislative Director 2020–2021 | Communications Director 2017–2020', exact: true })).toBeVisible();
    await expect(page.locator('.resume-job-meta').last()).toContainText('April 2015–January 2017');
    const pdfPath = focus === 'research' ? '/resumes/Alejandro_Pena_Resume.pdf' : '/resumes/Alejandro_Pena_Software_Resume.pdf';
    const view = page.getByRole('link', { name: 'View PDF', exact: true });
    const download = page.getByRole('link', { name: 'Download PDF', exact: true });
    await expect(view).toHaveAttribute('href', pdfPath);
    expect(await view.getAttribute('download')).toBeNull();
    await expect(download).toHaveAttribute('href', pdfPath);
    expect(await download.getAttribute('download')).not.toBeNull();
    const pdf = await request.get(pdfPath);
    expect(pdf.status()).toBe(200);
    expect(pdf.headers()['content-type']).toContain('application/pdf');
    expect(pdf.headers()['content-disposition'] ?? '').not.toContain('attachment');
    await expect(page.getByRole('link', { name: 'adpena@gmail.com', exact: true })).toHaveAttribute('href', 'mailto:adpena@gmail.com');
    await expect(page.getByRole('link', { name: '(512) 808-7500', exact: true })).toHaveAttribute('href', 'tel:+15128087500');
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth + 1)).toBe(true);
  }
});
