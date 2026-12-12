import { expect, test, type Browser, type Page } from '@playwright/test';
import { answeredBefore } from './welcome';

// Online: three phones (three browser contexts) against the local room server. Create a room,
// join by code and by link, play one full round, and one player refreshes mid-round and gets
// the same seat and card back. Then a Ghost round: clues stay hidden until everyone sends.

const PHONE = {
  baseURL: 'http://localhost:4173',
  viewport: { width: 360, height: 740 },
  deviceScaleFactor: 1,
  isMobile: true,
  hasTouch: true,
};

interface Card {
  imposter: boolean;
  /** The word as shown (one line per language), or null for the imposter. */
  word: string | null;
  all: string;
}

async function phone(browser: Browser): Promise<Page> {
  const context = await browser.newContext(PHONE);
  await answeredBefore(context);
  return context.newPage();
}

async function holdCard(page: Page): Promise<Card> {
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

/** Three phones in one room: Ana creates it, Bilu joins with the link, Chand types the code. */
async function room(browser: Browser) {
  const [a, b, c] = await Promise.all([phone(browser), phone(browser), phone(browser)]);
  await a.goto('/');
  await a.getByTestId('home-online').click();
  await a.getByLabel('Your name').fill('Ana');
  await a.getByRole('button', { name: 'Create a room' }).click();
  const code = (await a.getByTestId('room-code').innerText()).trim();
  expect(code).toMatch(/^[A-Z]{5}$/);

  await b.goto(`/join/${code}`);
  await expect(b.locator('#online-code')).toHaveValue(code);
  await b.getByLabel('Your name').fill('Bilu');
  await b.getByRole('button', { name: 'Join', exact: true }).click();

  await c.goto('/');
  await c.getByTestId('home-online').click();
  await c.getByLabel('Your name').fill('Chand');
  await c.locator('#online-code').fill(code.toLowerCase());
  await c.getByRole('button', { name: 'Join', exact: true }).click();

  for (const p of [a, b, c]) {
    await expect(p.getByTestId('lobby-players').getByRole('listitem')).toHaveCount(3);
  }
  // Only the host may start; the others wait.
  await expect(b.getByTestId('start-game')).toHaveCount(0);
  await expect(b.getByText('Waiting for the host to start…')).toBeVisible();
  return { a, b, c, code, all: { Ana: a, Bilu: b, Chand: c } as Record<string, Page> };
}

test('three phones play a round online; a refresh keeps the seat', async ({ browser }) => {
  const { a, b, all } = await room(browser);
  await a.getByTestId('start-game').click();

  // Everyone looks at their own card on their own phone.
  const cards: Record<string, Card> = {};
  for (const [name, p] of Object.entries(all)) {
    await expect(p.getByTestId('seen-it')).toBeDisabled();
    cards[name] = await holdCard(p);
  }
  const imposters = Object.keys(cards).filter((n) => cards[n]!.imposter);
  expect(imposters).toHaveLength(1);
  const imposter = imposters[0]!;
  const words = new Set(
    Object.keys(cards)
      .filter((n) => n !== imposter)
      .map((n) => cards[n]!.word),
  );
  expect(words.size).toBe(1);
  const lines = [...words][0]!
    .split('\n')
    .map((l) => l.trim())
    .filter(Boolean);
  // Secrecy: the imposter's phone never got the word, in either language.
  for (const line of lines) expect(cards[imposter]!.all).not.toContain(line);

  // Bilu refreshes before tapping Seen it: same seat, same card.
  await b.reload();
  expect(await holdCard(b)).toEqual(cards.Bilu);
  for (const p of Object.values(all)) await p.getByTestId('seen-it').click();

  // Clues: 3 players x 2 clue rounds. The speaker types or says it out loud.
  let refreshed = false;
  for (let turn = 0; turn < 6; turn++) {
    const speaker = await (async () => {
      for (;;) {
        for (const [name, p] of Object.entries(all)) {
          if (await p.getByTestId('clue-input').isVisible()) return name;
        }
        await a.waitForTimeout(100);
      }
    })();
    const p = all[speaker]!;
    if (turn === 2 && !refreshed) {
      // Mid-round refresh: the clues so far and the turn come back.
      refreshed = true;
      const before = await p.getByTestId('clue-list').innerText();
      await p.reload();
      await expect(p.getByTestId('clue-input')).toBeVisible();
      await expect.poll(() => p.getByTestId('clue-list').innerText()).toBe(before);
    }
    if (turn % 2 === 0) {
      await p.getByTestId('clue-input').fill(`<b>clue ${turn}</b>`);
      await p.getByTestId('send-clue').click();
    } else {
      await p.getByTestId('said-it').click();
    }
    await expect(a.getByTestId('clue-list').getByRole('listitem')).toHaveCount(turn + 1);
  }
  // The typed clues stay on screen during the discussion.
  // Tags are stripped by the engine; the text arrives as text.
  await expect(b.getByTestId('clue-list')).toContainText('clue 0');
  await expect(b.getByTestId('clue-list')).not.toContainText('<b>');

  // Discussion: only the host moves on.
  for (const p of Object.values(all))
    await expect(p.getByRole('heading', { name: 'Discuss' })).toBeVisible();
  await expect(b.getByRole('button', { name: 'Go to the vote' })).toHaveCount(0);
  await a.getByRole('button', { name: 'Go to the vote' }).click();

  let voted = 0;
  // Everyone votes on their own phone: the imposter, or (for the imposter) someone else.
  for (const [name, p] of Object.entries(all)) {
    await expect(p.getByRole('radio', { name, exact: true })).toHaveCount(0);
    const target = name === imposter ? Object.keys(all).find((n) => n !== imposter)! : imposter;
    await p.getByRole('radio', { name: target, exact: true }).click();
    await p.getByTestId('cast-vote').click();
    // The last vote ends the voting at once; the others see their vote while they wait.
    if (voted++ < 2) await expect(p.getByTestId('my-vote')).toHaveText(`You voted for ${target}`);
  }

  for (const p of Object.values(all)) {
    await expect(p.getByRole('heading', { name: `${imposter} was voted out…` })).toBeVisible();
  }
  await a.getByTestId('result-card').click();
  await expect(a.getByTestId('result-role')).toHaveText('…and was the imposter!');

  // Last gasp: only the caught imposter's phone may guess.
  const host = a;
  await host.getByRole('button', { name: 'Last gasp' }).click();
  const caught = all[imposter]!;
  await caught.getByTestId('guess-input').fill('definitely not it');
  await caught.getByTestId('send-guess').click();

  for (const p of Object.values(all)) {
    await expect(p.getByRole('heading', { name: 'Scores' })).toBeVisible();
    for (const name of Object.keys(all)) await expect(p.getByTestId('scores')).toContainText(name);
  }
  // Now, and only now, the word is public.
  await expect(b.getByText(lines[lines.length - 1]!).first()).toBeVisible();
});

test('ghost round: everyone types, the clues appear together', async ({ browser }) => {
  const { a, b, c, all } = await room(browser);
  await a.getByRole('radio', { name: /Ghost round/ }).click();
  await expect(b.getByText('Ghost round', { exact: true })).toBeVisible();
  await a.getByTestId('start-game').click();

  for (const p of Object.values(all)) {
    await holdCard(p);
    await p.getByTestId('seen-it').click();
  }

  for (let clueRound = 1; clueRound <= 2; clueRound++) {
    await expect(a.getByText('Everyone types a clue. They appear together.')).toBeVisible();
    await a.getByTestId('clue-input').fill(`ana ${clueRound}`);
    await a.getByTestId('send-clue').click();
    await expect(a.getByText('Sent. Waiting for the others.')).toBeVisible();
    // Bilu sees that Ana sent one, but not what it says.
    await expect(b.getByTestId('clue-list')).toContainText('Hidden until everyone sends');
    await expect(b.getByTestId('clue-list')).not.toContainText(`ana ${clueRound}`);
    await b.getByTestId('clue-input').fill(`bilu ${clueRound}`);
    await b.getByTestId('send-clue').click();
    await c.getByTestId('clue-input').fill(`chand ${clueRound}`);
    await c.getByTestId('send-clue').click();
    if (clueRound === 1) {
      // All three sent: everyone sees them.
      for (const p of Object.values(all)) {
        await expect(p.getByTestId('clue-list')).toContainText('ana 1');
        await expect(p.getByTestId('clue-list')).toContainText('chand 1');
      }
    }
  }
  for (const p of Object.values(all)) {
    await expect(p.getByRole('heading', { name: 'Discuss' })).toBeVisible();
  }
});
