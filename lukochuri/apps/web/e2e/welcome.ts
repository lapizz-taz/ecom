import { expect, type BrowserContext, type Page } from '@playwright/test';

/** Answers the first-launch "Where are you playing?" question. */
export async function chooseCountry(page: Page, country = 'us') {
  await expect(page.getByTestId('countries')).toBeVisible();
  await page.locator(`[data-country=${country}]`).click();
  await expect(page.getByTestId('countries')).toHaveCount(0);
}

/** A phone that answered the question before (English, United States): no question shown. */
export async function answeredBefore(context: BrowserContext) {
  await context.addInitScript(() => {
    if (localStorage.getItem('lukochuri:v1')) return;
    const prefs = { lang: 'en', country: 'us' };
    localStorage.setItem('lukochuri:v1', JSON.stringify({ state: { prefs }, version: 1 }));
  });
}
