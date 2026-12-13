import { expect, test, type Browser, type Page } from '@playwright/test';
import { chooseCountry } from './welcome';

// Phase 7 checkpoint: make a custom pack in one browser, share it as a link, open the link in a
// second browser, add the pack there and play a one-phone round dealt only from it.

const WORDS = ['Tea stall', 'Rickshaw bell', 'Rooftop', 'Monsoon', 'Power cut'];
const BANGLA_ONLY = 'ঘুড়ি';
const PACK = 'Our street';
const NAMES = ['Rafi', 'Mitu', 'Joy', 'Nila'];

async function freshPhone(browser: Browser, baseURL: string) {
  const context = await browser.newContext({
    viewport: { width: 360, height: 740 },
    permissions: ['clipboard-read', 'clipboard-write'],
    baseURL,
  });
  // No share sheet in the test browser: the app falls back to copying the link.
  await context.addInitScript(() => {
    Object.defineProperty(navigator, 'share', { value: undefined, configurable: true });
  });
  const page = await context.newPage();
  await page.goto('/');
  await page.evaluate(() => localStorage.clear());
  await page.reload();
  await chooseCountry(page);
  return { context, page };
}

async function makePack(page: Page) {
  await page.getByTestId('home-packs').click();
  await expect(page.getByRole('banner')).toContainText('Word packs');
  await page.getByTestId('new-pack').click();

  await page.getByTestId('pack-name').fill(`<b>${PACK}</b>`);
  // Four words only: saving is refused until there are five.
  for (let i = 0; i < 4; i++) {
    await page.getByRole('textbox', { name: `Word ${i + 1}`, exact: true }).fill(WORDS[i]!);
  }
  await page.getByTestId('save-pack').click();
  await expect(page.getByText('A pack needs at least 5 words.')).toBeVisible();

  // One column, any language: the fifth word is in Bangla, the sixth in English.
  await page.getByRole('textbox', { name: 'Word 5', exact: true }).fill(BANGLA_ONLY);
  await page.getByTestId('add-word').click();
  await page.getByRole('textbox', { name: 'Word 6', exact: true }).fill(WORDS[4]!);
  await page.getByTestId('save-pack').click();

  const mine = page.getByTestId('custom-packs');
  await expect(mine).toContainText(PACK);
  await expect(mine).not.toContainText('<b>');
  await expect(mine).toContainText('6 words');
}

test('a custom pack shared by link and played on another phone', async ({ browser, baseURL }) => {
  const a = await freshPhone(browser, baseURL!);
  await makePack(a.page);

  await a.page.getByTestId('share-pack').click();
  await expect(a.page.getByText('Link copied. Send it to your friends.')).toBeVisible();
  const link = await a.page.evaluate(() => navigator.clipboard.readText());
  expect(link).toMatch(/\/#pack=[zj][A-Za-z0-9_-]+$/);
  // The words travel in the hash, which never reaches a server.
  const url = new URL(link);
  expect(url.search).toBe('');
  expect(url.pathname).toBe('/');

  // Second phone: open the link, add the pack.
  const b = await freshPhone(browser, baseURL!);
  await b.page.goto(link);
  await expect(b.page.getByTestId('import-name')).toHaveText(PACK);
  await expect(b.page.getByText('6 words')).toBeVisible();
  // The address loses the pack once it is read.
  await expect.poll(() => new URL(b.page.url()).hash).toBe('');
  // The words are not shown before the game.
  for (const w of WORDS) await expect(b.page.getByText(w)).toHaveCount(0);
  await b.page.getByTestId('import-pack').click();
  await expect(b.page.getByText('Pack added')).toBeVisible();
  await expect(b.page.getByTestId('custom-packs')).toContainText(PACK);

  // Play a round with only that pack.
  await b.page.getByRole('button', { name: 'Back' }).click();
  await b.page.getByRole('button', { name: 'One phone' }).click();
  for (let i = 0; i < NAMES.length; i++) {
    await b.page.getByRole('textbox', { name: `Name ${i + 1}` }).fill(NAMES[i]!);
  }
  await b.page.getByTestId('tile-packs').click();
  const tiles = b.page.locator('button[aria-pressed]');
  for (const tile of await tiles.all()) {
    const text = await tile.innerText();
    const on = (await tile.getAttribute('aria-pressed')) === 'true';
    if (on !== text.includes(PACK)) await tile.click();
  }
  await expect(b.page.locator('button[aria-pressed=true]')).toHaveCount(1);
  await expect(b.page.locator('button[aria-pressed=true]')).toContainText(PACK);
  await b.page.getByRole('dialog').getByRole('button', { name: 'Done' }).click();
  // The other voting option: a secret ballot, one voter at a time.
  await b.page.getByTestId('tile-rules').click();
  await b.page.getByRole('radio', { name: 'Secret ballot' }).click();
  await b.page.getByRole('dialog').getByRole('button', { name: 'Done' }).click();
  await b.page.getByRole('button', { name: 'Start game' }).click();

  // Reveal: every civilian gets the same word, and it is one of the pack's.
  const civilianWords = new Set<string>();
  let imposter = '';
  for (const name of NAMES) {
    await b.page.getByTestId('name-grid').getByRole('button', { name, exact: true }).click();
    const card = b.page.getByTestId('peek-card');
    const box = (await card.boundingBox())!;
    await b.page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
    await b.page.mouse.down();
    await expect(b.page.getByTestId('card-face')).toBeVisible();
    if (await b.page.getByTestId('card-imposter').isVisible()) {
      imposter = name;
    } else {
      civilianWords.add((await b.page.getByTestId('card-word').innerText()).trim());
    }
    await b.page.mouse.up();
    await b.page.getByRole('button', { name: 'Done' }).click();
  }
  expect(imposter).not.toBe('');
  expect(civilianWords.size).toBe(1);
  const dealt = [...civilianWords][0]!;
  expect([...WORDS, BANGLA_ONLY]).toContain(dealt);

  // Clues, discussion, vote, result and Last Gasp, to the scores.
  await expect(b.page.getByTestId('speaker')).toBeVisible();
  await b.page.getByRole('button', { name: 'Everyone has spoken' }).click();
  await b.page.getByRole('button', { name: 'Go to the vote' }).click();
  // The vote on the phone: tap your name, pick, confirm, and the names come back.
  for (const voter of NAMES) {
    await b.page.getByTestId('name-grid').getByRole('button', { name: voter, exact: true }).click();
    await expect(b.page.getByRole('radio', { name: voter, exact: true })).toHaveCount(0);
    const target = voter === imposter ? NAMES.find((n) => n !== imposter)! : imposter;
    await b.page.getByRole('radio', { name: target, exact: true }).click();
    await b.page.getByRole('button', { name: `Vote for ${target}` }).click();
  }
  await expect(b.page.getByRole('heading', { name: `${imposter} was voted out…` })).toBeVisible();
  await b.page.getByRole('button', { name: 'Last gasp' }).click();
  await b.page.getByPlaceholder('The secret word').fill(dealt);
  await b.page.getByRole('button', { name: 'Guess', exact: true }).click();
  await expect(b.page.getByText('Right! The imposter steals points.')).toBeVisible();

  await a.context.close();
  await b.context.close();
});

test('a broken pack link says so', async ({ page }) => {
  await page.goto('/#pack=zNotARealPack');
  // A first launch asks the country first; the link waits for the answer.
  await chooseCountry(page);
  await expect(page.getByText('This pack link is broken.')).toBeVisible();
  await page.getByRole('button', { name: 'Home' }).click();
  await expect(page.getByRole('button', { name: 'One phone' })).toBeVisible();
});

test('a host plays their own pack in an online room', async ({ browser, baseURL }) => {
  const phones = await Promise.all(
    ['Ana', 'Bilu', 'Chand'].map(() => freshPhone(browser, baseURL!)),
  );
  const [a, b, c] = phones.map((p) => p.page) as [Page, Page, Page];
  await makePack(a);

  // Ana opens a room from the packs screen's way home.
  await a.getByRole('button', { name: 'Back' }).click();
  await a.getByTestId('home-online').click();
  await a.getByLabel('Your name').fill('Ana');
  await a.getByRole('button', { name: 'Create a room' }).click();
  const code = (await a.getByTestId('room-code').innerText()).trim();
  for (const [p, name] of [
    [b, 'Bilu'],
    [c, 'Chand'],
  ] as const) {
    await p.goto(`/join/${code}`);
    await p.getByLabel('Your name').fill(name);
    await p.getByRole('button', { name: 'Join', exact: true }).click();
  }
  for (const p of [a, b, c]) {
    await expect(p.getByTestId('lobby-players').getByRole('listitem')).toHaveCount(3);
  }

  // Only Ana's pack: the guests see its name, not its words.
  const tiles = a.locator('button[aria-pressed]');
  for (const tile of await tiles.all()) {
    const on = (await tile.getAttribute('aria-pressed')) === 'true';
    if (on !== (await tile.innerText()).includes(PACK)) await tile.click();
  }
  await expect(a.locator('button[aria-pressed=true]')).toHaveCount(1);
  for (const p of [b, c]) await expect(p.getByText(PACK)).toBeVisible();
  for (const p of [b, c]) {
    for (const w of WORDS) expect(await p.content()).not.toContain(w);
  }
  await a.getByTestId('start-game').click();

  const words = new Set<string>();
  for (const p of [a, b, c]) {
    const card = p.getByTestId('peek-card');
    const box = (await card.boundingBox())!;
    await p.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
    await p.mouse.down();
    await expect(p.getByTestId('card-face')).toBeVisible();
    if (!(await p.getByTestId('card-imposter').isVisible())) {
      words.add((await p.getByTestId('card-word').innerText()).trim());
    }
    await p.mouse.up();
  }
  expect(words.size).toBe(1);
  expect([...WORDS, BANGLA_ONLY]).toContain([...words][0]);

  for (const p of phones) await p.context.close();
});
