import { expect, test, type Page } from '@playwright/test';
import { chooseCountry } from './welcome';

// A full one-phone game for 4 players over 2 rounds at 360x740: setup, pass-and-peek reveal,
// clues, discussion, secret ballot, the result flip, Last Gasp, scores and the end screen.
// And the short way (talking it out, the default): cards, one screen, hold, the answer.
// Also: the imposter's card never shows the word, and a reload mid-round keeps the game.

const NAMES = ['Rafi', 'তাসনিম', 'Mitu', 'Joy'];

async function holdCard(page: Page) {
  const card = page.getByTestId('peek-card');
  const box = (await card.boundingBox())!;
  await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
  await page.mouse.down();
  const face = page.getByTestId('card-face');
  await expect(face).toBeVisible();
  const imposter = await page.getByTestId('card-imposter').isVisible();
  const word = imposter ? null : await page.getByTestId('card-word').innerText();
  const all = await face.innerText();
  await page.mouse.up();
  await expect(face).toBeHidden();
  return { imposter, word, all };
}

async function revealAll(page: Page) {
  const cards: Record<string, { imposter: boolean; word: string | null; all: string }> = {};
  // Everyone's name is on one screen; "Not me" goes back without using up the turn.
  const grid = page.getByTestId('name-grid');
  await grid.getByRole('button', { name: NAMES[0], exact: true }).click();
  await page.getByRole('button', { name: 'Not me' }).click();
  await expect(grid.getByRole('button', { name: NAMES[0], exact: true })).toBeEnabled();
  // Any order works: here, the last name first.
  const order = [...NAMES].reverse();
  for (let i = 0; i < order.length; i++) {
    const name = order[i]!;
    await grid.getByRole('button', { name, exact: true }).click();
    await expect(page.getByTestId('pass-name')).toHaveText(name);
    // The card is covered until pressed, and Done waits until it has been seen.
    await expect(page.getByTestId('card-face')).toBeHidden();
    const done = page.getByRole('button', { name: 'Done' });
    await expect(done).toBeDisabled();
    cards[name] = await holdCard(page);
    await done.click();
    if (i < order.length - 1) {
      await expect(grid.getByRole('button', { name: `${name}, Seen it` })).toBeDisabled();
    }
  }
  const imposters = Object.keys(cards).filter((n) => cards[n]!.imposter);
  const civilians = Object.keys(cards).filter((n) => !cards[n]!.imposter);
  expect(imposters).toHaveLength(1);
  const words = new Set(civilians.map((n) => cards[n]!.word));
  expect(words.size).toBe(1);
  const word = [...words][0]!;
  // An English game deals English words only: no Bangla or Hindi script.
  expect(word).not.toMatch(/[\u0900-\u09FF]/);
  // Secrecy: the imposter's card never holds the word.
  expect(cards[imposters[0]!]!.all.toLowerCase()).not.toContain(word.toLowerCase());
  return { imposter: imposters[0]!, word };
}

async function playRound(page: Page, round: number, opts: { reloadMidRound?: boolean } = {}) {
  await expect(page.getByText(`Round ${round} of 3`).first()).toBeVisible();
  const { imposter, word } = await revealAll(page);

  // Clues are said out loud: one screen with the speaking order and one tap.
  await expect(page.getByTestId('speaker')).toBeVisible();
  await expect(page.getByTestId('speaker').getByRole('listitem')).toHaveCount(NAMES.length);
  if (opts.reloadMidRound) {
    await page.reload();
    await expect(page.getByTestId('speaker').getByRole('listitem')).toHaveCount(NAMES.length);
  }
  await page.getByRole('button', { name: 'Everyone has spoken' }).click();

  await expect(page.getByRole('heading', { name: 'Discuss' })).toBeVisible();
  await page.getByRole('button', { name: 'Go to the vote' }).click();

  // The secret ballot: tap your name, pick, confirm, and the names come back.
  for (const voter of NAMES) {
    await page.getByTestId('name-grid').getByRole('button', { name: voter, exact: true }).click();
    const target = voter === imposter ? NAMES.find((n) => n !== imposter)! : imposter;
    await page.getByRole('radio', { name: target, exact: true }).click();
    await page.getByRole('button', { name: `Vote for ${target}` }).click();
  }

  // Result: the voted player's card flips to show the role.
  await expect(page.getByRole('heading', { name: `${imposter} was voted out…` })).toBeVisible();
  await expect(page.getByTestId('result-role')).toHaveText('…and was the imposter!');
  // The word stays hidden until the Last Gasp is over.
  await expect(page.getByTestId('result-word')).toHaveCount(0);
  await page.getByRole('button', { name: 'Last gasp' }).click();

  // Last Gasp: wrong in round 1, right in round 2.
  await page.getByPlaceholder('The secret word').fill(round === 1 ? 'definitely not it' : word);
  await page.getByRole('button', { name: 'Guess', exact: true }).click();

  await expect(page.getByRole('heading', { name: 'Scores' })).toBeVisible();
  await expect(
    page.getByText(
      round === 1 ? 'Wrong! The civilians win.' : 'Right! The imposter steals points.',
    ),
  ).toBeVisible();
  return { imposter };
}

test('a 4-player one-phone game over 2 rounds', async ({ page }) => {
  await page.goto('/');
  await page.evaluate(() => localStorage.clear());
  await page.reload();

  // First launch: Bangladesh gives Bangla, and the language switch lives in Settings only.
  await expect(page.getByRole('heading', { name: 'Where are you playing?' })).toBeVisible();
  await chooseCountry(page, 'bd');
  await expect(page.getByRole('heading', { name: 'লুকোচুরি' })).toBeVisible();
  await expect(page.getByRole('radio', { name: 'EN' })).toHaveCount(0);
  await page.getByTestId('home-settings').click();
  await page.getByRole('radio', { name: 'English' }).click();
  await expect(page.getByText('Language changed.', { exact: false })).toBeVisible();
  await page.getByRole('button', { name: 'Back' }).click();

  await page.getByRole('button', { name: 'One phone' }).click();
  for (let i = 0; i < NAMES.length; i++) {
    await page.getByRole('textbox', { name: `Name ${i + 1}` }).fill(NAMES[i]!);
  }
  // The full game: secret ballot and 3 rounds, both under Rules.
  await page.getByTestId('tile-rules').click();
  await page.getByRole('radio', { name: 'Secret ballot' }).click();
  await page
    .getByRole('radiogroup', { name: 'Rounds', exact: true })
    .getByRole('radio', { name: '3' })
    .click();
  await page.getByRole('dialog').getByRole('button', { name: 'Done' }).click();
  await page.getByRole('button', { name: 'Start game' }).click();

  const first = await playRound(page, 1, { reloadMidRound: true });
  // Round 1: imposter caught, guess wrong → each civilian +2.
  const scores1 = page.getByTestId('scores');
  for (const n of NAMES) {
    await expect(scores1.getByRole('listitem').filter({ hasText: n })).toContainText(
      n === first.imposter ? '0' : '2',
    );
  }
  await page.getByRole('button', { name: 'Next round' }).click();

  await playRound(page, 2);
  await page.getByRole('button', { name: 'End game' }).click();

  await expect(page.getByTestId('winner')).toBeVisible();
  await expect(page.getByText('Most points as the imposter')).toBeVisible();

  // Play again deals a new game with the same four players.
  await page.getByRole('button', { name: 'Play again' }).click();
  await expect(page.getByTestId('name-grid').getByRole('button')).toHaveCount(4);
});

test('start is blocked with fewer than 3 players', async ({ page }) => {
  await page.goto('/');
  await page.evaluate(() => localStorage.clear());
  await page.reload();
  await chooseCountry(page);
  await page.getByRole('button', { name: 'One phone' }).click();
  await page
    .getByRole('button', { name: /^Remove/ })
    .first()
    .click();
  await page
    .getByRole('button', { name: /^Remove/ })
    .first()
    .click();
  await expect(page.getByText('Add at least 3 players to start.')).toBeVisible();
  await expect(page.getByRole('button', { name: 'Start game' })).toBeDisabled();
});

for (const [country, lang, script, other] of [
  ['in', 'hi', /[\u0900-\u097F]/, /[\u0980-\u09FF]/],
  ['bd', 'bn', /[\u0980-\u09FF]/, /[\u0900-\u0963\u0966-\u097F]/],
  ['us', 'en', /^[^\u0900-\u09FF]*$/, /[\u0900-\u09FF]/],
] as const) {
  test(`the country picks the language and its packs only (${country})`, async ({ page }) => {
    await page.goto('/');
    await page.evaluate(() => localStorage.clear());
    await page.reload();
    await chooseCountry(page, country);
    await expect(page.locator('html')).toHaveAttribute('lang', lang);
    await page.getByTestId('home-packs').click();
    const packs = await page.locator('main').innerText();
    expect(packs).toMatch(script);
    expect(packs).not.toMatch(other);
  });
}

for (const [country, langs] of [
  ['us', []],
  ['ca', []],
  ['in', ['हिन्दी', 'English']],
  ['bd', ['বাংলা', 'English']],
] as const) {
  test(`Settings offers only the country's languages (${country})`, async ({ page }) => {
    await page.goto('/');
    await page.evaluate(() => localStorage.clear());
    await page.reload();
    await chooseCountry(page, country);
    await page.getByTestId('home-settings').click();
    await expect(page.getByTestId('settings-country')).toBeVisible();
    const group = page.getByRole('radiogroup', { name: /^(Language|ভাষা|भाषा)$/ });
    if (langs.length === 0) {
      // English only: no language to choose, and not a letter of Bangla or Hindi anywhere.
      await expect(group).toHaveCount(0);
      expect(await page.locator('main').innerText()).not.toMatch(/[ऀ-৿]/);
    } else {
      await expect(group.getByRole('radio')).toHaveText([...langs]);
    }
  });
}

test('changing the country in Settings changes the language and the packs', async ({ page }) => {
  await page.goto('/');
  await page.evaluate(() => localStorage.clear());
  await page.reload();
  await chooseCountry(page, 'us');
  await page.getByTestId('home-settings').click();
  await page.getByTestId('settings-country').selectOption('in');
  await expect(page.locator('html')).toHaveAttribute('lang', 'hi');
  await page.getByTestId('settings-country').selectOption('gb');
  await expect(page.locator('html')).toHaveAttribute('lang', 'en');
  await page.getByTestId('settings-country').selectOption('bd');
  await expect(page.locator('html')).toHaveAttribute('lang', 'bn');
  await page
    .getByRole('button', { name: /^(Back|পেছনে|पीछे)$/ })
    .first()
    .click();
  await page.getByTestId('home-packs').click();
  expect(await page.locator('main').innerText()).toMatch(/[ঀ-৿]/);
});

test('double trouble: each imposter sees the other on their card, nobody else does', async ({
  page,
}) => {
  await page.goto('/');
  await page.evaluate(() => localStorage.clear());
  await page.reload();
  await chooseCountry(page);
  await page.getByRole('button', { name: 'One phone' }).click();
  const names = ['Rafi', 'Mitu', 'Joy', 'Nila', 'Arif', 'Sara', 'Tom'];
  for (let i = 4; i < names.length; i++) {
    await page.getByRole('button', { name: 'Add player' }).click();
  }
  for (let i = 0; i < names.length; i++) {
    await page.getByRole('textbox', { name: `Name ${i + 1}` }).fill(names[i]!);
  }
  await page.getByTestId('tile-rules').click();
  await page.getByRole('radio', { name: /Double trouble/ }).click();
  await page.getByRole('dialog').getByRole('button', { name: 'Done' }).click();
  await page.getByRole('button', { name: 'Start game' }).click();

  const partnerOf: Record<string, string | null> = {};
  for (const name of names) {
    await page.getByTestId('name-grid').getByRole('button', { name, exact: true }).click();
    const card = page.getByTestId('peek-card');
    const box = (await card.boundingBox())!;
    await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
    await page.mouse.down();
    await expect(page.getByTestId('card-face')).toBeVisible();
    if (await page.getByTestId('card-imposter').isVisible()) {
      const line = await page.getByTestId('card-partner').innerText();
      partnerOf[name] = names.find((n) => n !== name && line.includes(n)) ?? '?';
    } else {
      await expect(page.getByTestId('card-partner')).toHaveCount(0);
    }
    await page.mouse.up();
    await page.getByRole('button', { name: 'Done' }).click();
  }
  const imposters = Object.keys(partnerOf);
  expect(imposters).toHaveLength(2);
  expect(partnerOf[imposters[0]!]).toBe(imposters[1]);
  expect(partnerOf[imposters[1]!]).toBe(imposters[0]);
});

test('talk it out: two imposters, the cards, one screen, hold, the answer, play again', async ({
  page,
}) => {
  await page.goto('/');
  await page.evaluate(() => localStorage.clear());
  await page.reload();
  await chooseCountry(page);
  await page.getByRole('button', { name: 'One phone' }).click();
  for (let i = 0; i < NAMES.length; i++) {
    await page.getByRole('textbox', { name: `Name ${i + 1}` }).fill(NAMES[i]!);
  }

  // Two imposters is one tap, from 4 players.
  const tile = page.getByTestId('tile-imposters');
  await expect(tile).toHaveAccessibleName('Imposters: One imposter');
  await tile.click();
  await expect(tile).toHaveAccessibleName('Imposters: Two imposters');
  await expect(
    page.getByText('Lots of imposters for this many players', { exact: false }),
  ).toBeVisible();

  // The 18+ packs have a section of their own, behind the age switch.
  await page.getByTestId('tile-packs').click();
  const adult = page.getByTestId('adult-packs');
  await expect(adult.getByRole('button', { name: /Crazy Night/ })).toHaveCount(0);
  await adult.getByRole('switch', { name: /18 or older/ }).click();
  await expect(adult.getByRole('button', { name: /Crazy Night/ })).toBeVisible();
  await page.getByRole('dialog').getByRole('button', { name: 'Done' }).click();

  await page.getByRole('button', { name: 'Start game' }).click();

  // The cards, any order; each imposter's card names the other.
  const imposters: string[] = [];
  for (const name of NAMES) {
    await page.getByTestId('name-grid').getByRole('button', { name, exact: true }).click();
    const card = page.getByTestId('peek-card');
    const box = (await card.boundingBox())!;
    await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
    await page.mouse.down();
    await expect(page.getByTestId('card-face')).toBeVisible();
    if (await page.getByTestId('card-imposter').isVisible()) {
      imposters.push(name);
      await expect(page.getByTestId('card-partner')).toBeVisible();
    }
    await page.mouse.up();
    await page.getByRole('button', { name: 'Done' }).click();
  }
  expect(imposters).toHaveLength(2);

  // One screen: who starts and the way round. No clues to type, no vote.
  await expect(page.getByTestId('talk-starts')).toContainText('starts');
  await expect(page.getByTestId('seat')).toHaveCount(NAMES.length);

  // A tap is not enough: it takes a hold.
  const hold = page.getByTestId('hold-reveal');
  await hold.click();
  await expect(page.getByTestId('answer-imposters')).toHaveCount(0);
  const box = (await hold.boundingBox())!;
  await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
  await page.mouse.down();
  await expect(page.getByTestId('answer-imposters')).toBeVisible({ timeout: 3000 });
  await page.mouse.up();
  for (const name of imposters) {
    await expect(page.getByTestId('answer-imposters')).toContainText(name);
  }
  await expect(page.getByTestId('result-word')).not.toBeEmpty();

  // Play again: straight into the next round's cards.
  await page.getByRole('button', { name: 'Play again' }).click();
  await expect(page.getByText('Round 2')).toBeVisible();
  await expect(page.getByTestId('name-grid').getByRole('button')).toHaveCount(4);
});
