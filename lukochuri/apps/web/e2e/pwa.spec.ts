import { chromium, expect, test, type Page } from '@playwright/test';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { chooseCountry } from './welcome';

async function fresh(page: Page) {
  await page.goto('/');
  await page.evaluate(() => localStorage.clear());
  await page.reload();
  await chooseCountry(page);
}

// Chrome's own install check. It needs the full Chromium build (the headless shell answers []
// for any page) and a normal profile (an incognito context always fails with "in-incognito").
test('installable: Chrome finds no install problem, and does for a page with no manifest', async ({
  baseURL,
}) => {
  const dir = mkdtempSync(join(tmpdir(), 'lukochuri-install-'));
  const ctx = await chromium.launchPersistentContext(dir, {
    channel: process.env.PW_CHROMIUM ? undefined : 'chromium',
    executablePath: process.env.PW_CHROMIUM,
  });
  try {
    const page = await ctx.newPage();
    const cdp = await ctx.newCDPSession(page);
    const errors = async () =>
      (await cdp.send('Page.getInstallabilityErrors')).installabilityErrors.map((e) => e.errorId);

    // The control: a page with no manifest must fail, or the check below proves nothing.
    await page.goto(`${baseURL}/sw.js`);
    expect(await errors()).toContain('no-manifest');

    await page.goto(`${baseURL}/`);
    await page.evaluate(() => navigator.serviceWorker.ready);
    await page.reload();
    await expect.poll(() => page.evaluate(() => !!navigator.serviceWorker.controller)).toBe(true);
    const manifest = await page.evaluate(async () => {
      const href = document.querySelector('link[rel=manifest]')?.getAttribute('href');
      return href ? (await fetch(href)).json() : null;
    });
    expect(manifest).toMatchObject({ name: 'Lukochuri', display: 'standalone', start_url: '/' });
    const sizes = manifest.icons.map(
      (i: { sizes: string; purpose?: string }) => `${i.sizes} ${i.purpose ?? ''}`,
    );
    expect(sizes).toEqual(expect.arrayContaining(['192x192 ', '512x512 ', '512x512 maskable']));
    for (const icon of manifest.icons) {
      expect((await page.request.get(`${baseURL}/${icon.src}`)).ok()).toBe(true);
    }
    expect(await errors()).toEqual([]);
  } finally {
    await ctx.close();
    rmSync(dir, { recursive: true, force: true });
  }
});

test('One Phone works offline after the first visit', async ({ page, context }) => {
  await fresh(page);
  await page.evaluate(() => navigator.serviceWorker.ready);
  // The first page load is not controlled by the service worker yet; the next one is.
  await page.reload();
  await expect.poll(() => page.evaluate(() => !!navigator.serviceWorker.controller)).toBe(true);

  await context.setOffline(true);
  await page.reload();
  await page.getByRole('button', { name: 'One phone' }).click();
  const names = ['Rafi', 'তাসনিম', 'Mitu'];
  for (let i = 0; i < 3; i++)
    await page.getByRole('textbox', { name: `Name ${i + 1}` }).fill(names[i]!);
  await page
    .getByRole('button', { name: /^Remove/ })
    .last()
    .click();
  await page.getByRole('button', { name: 'Start game' }).click();
  await page.getByTestId('name-grid').getByRole('button').first().click();
  await expect(page.getByTestId('pass-name')).toBeVisible();
  const card = page.getByTestId('peek-card');
  const box = (await card.boundingBox())!;
  await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
  await page.mouse.down();
  await expect(page.getByTestId('card-face')).toBeVisible();
  await page.mouse.up();
  // Bangla text renders with the cached Bangla font.
  const bangla = await page.evaluate(() => document.fonts.check('16px "Hind Siliguri"', 'অ'));
  expect(bangla).toBe(true);
  await context.setOffline(false);
});

test('How to play: four cards, then straight to a new game', async ({ page }) => {
  await fresh(page);
  await page.getByRole('button', { name: 'How to play' }).click();
  await expect(page.getByRole('heading', { name: 'Everyone gets a word' })).toBeVisible();
  for (const title of ['Give one clue each', 'Talk, then vote', 'The last gasp']) {
    await page.getByRole('button', { name: 'Next', exact: true }).first().click();
    await expect(page.getByRole('heading', { name: title })).toBeVisible();
  }
  await page.getByRole('button', { name: 'Let’s play' }).click();
  await expect(page.getByRole('heading', { name: 'Players' })).toBeVisible();
});

test('Settings: theme, 18+ packs and reset', async ({ page }) => {
  await fresh(page);
  await page.getByRole('button', { name: 'Settings' }).click();
  await page.getByRole('radio', { name: 'Light' }).click();
  await expect(page.locator('html')).toHaveAttribute('data-theme', 'light');
  await page.getByRole('radio', { name: 'Dark' }).click();
  await expect(page.locator('html')).toHaveAttribute('data-theme', 'dark');

  // 18+ packs appear in Setup only when switched on.
  await page.getByRole('switch', { name: /Show 18\+ packs/ }).click();
  await page.getByRole('button', { name: 'Back' }).click();
  await page.getByRole('button', { name: 'One phone' }).click();
  await page.getByTestId('tile-packs').click();
  await expect(page.getByRole('button', { name: /After Dark/ })).toBeVisible();
  await page.getByRole('dialog').getByRole('button', { name: 'Done' }).click();
  await page.getByRole('button', { name: 'Back' }).click();

  await page.getByRole('button', { name: 'Settings' }).click();
  await page.getByRole('button', { name: 'Reset all data' }).click();
  await page.getByRole('alertdialog').getByRole('button', { name: 'Delete' }).click();
  await expect(page.getByText('Everything on this phone was reset.')).toBeVisible();
  await page.getByRole('button', { name: 'One phone' }).click();
  await page.getByTestId('tile-packs').click();
  await expect(page.getByRole('button', { name: /After Dark/ })).toHaveCount(0);
});
