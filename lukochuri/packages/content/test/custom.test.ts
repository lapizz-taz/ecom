import { describe, expect, it } from 'vitest';
import { applyAction, createGame, viewFor } from '@lukochuri/engine';
import {
  catalogFor,
  customProblems,
  decodePackLink,
  emptyWord,
  encodePackLink,
  MAX_CUSTOM_WORDS,
  newCustomId,
  packPayloadFrom,
  parseCustomPack,
  toEnginePack,
  PackSchema,
  type CustomPack,
} from '../src';

const word = (en: string, bn = '', close = '', hint = '') => ({ en, bn, close, hint });

function pack(n = 6): CustomPack {
  return {
    id: 'custom-abc123',
    name: 'Office jokes',
    emoji: '🗂️',
    words: [
      word('Stapler', 'স্ট্যাপলার', 'Paper clip', 'Click'),
      word('', 'চায়ের কাপ'),
      ...Array.from({ length: n - 2 }, (_, i) => word(`Thing ${i + 1}`)),
    ],
  };
}

describe('custom packs', () => {
  it('makes ids that fit the schema', () => {
    const ids = new Set(Array.from({ length: 50 }, newCustomId));
    expect(ids.size).toBe(50);
    for (const id of ids) expect(parseCustomPack({ ...pack(), id })).not.toBeNull();
  });

  it('needs a name and at least 5 words; empty rows do not count', () => {
    expect(customProblems(pack(5))).toEqual([]);
    const short = { ...pack(4), words: [...pack(4).words, emptyWord(), emptyWord()] };
    expect(customProblems(short)).toEqual([{ code: 'minWords', min: 5 }]);
    expect(customProblems({ ...pack(), name: '  <b></b> ' })).toEqual([{ code: 'name' }]);
    expect(parseCustomPack(pack(4))).toBeNull();
    expect(
      parseCustomPack({ ...pack(), words: Array(MAX_CUSTOM_WORDS + 1).fill(word('x')) }),
    ).toBeNull();
  });

  it('finds duplicates in either language and a close word equal to the word', () => {
    const p = pack();
    p.words.push(word('stapler!'), word('Pen', '', 'pen'));
    expect(customProblems(p)).toEqual([
      { code: 'duplicate', index: 6 },
      { code: 'closeSame', index: 7 },
    ]);
  });

  it('cleans text: HTML and control characters go, lengths are capped', () => {
    const p = parseCustomPack({
      ...pack(),
      name: '<script>x</script>Team\u0007 night',
      words: [...pack().words, word('a'.repeat(80))],
    })!;
    expect(p.name).toBe('xTeam night');
    expect(p.words.at(-1)!.en).toHaveLength(40);
    expect(parseCustomPack({ ...pack(), extra: 1 })).toBeNull();
    expect(parseCustomPack({ ...pack(), id: 'deshi-food' })).toBeNull();
  });

  it('turns into an engine pack that passes the pack checks for custom packs', () => {
    const engine = toEnginePack(pack());
    expect(engine.words[0]).toMatchObject({
      en: 'Stapler',
      bn: 'স্ট্যাপলার',
      close: { en: 'Paper clip', bn: 'Paper clip' },
      hints: [{ en: 'Click', bn: 'Click' }],
    });
    // One language fills the other; no hint means the pack name.
    expect(engine.words[1]).toMatchObject({ en: 'চায়ের কাপ', bn: 'চায়ের কাপ' });
    expect(engine.words[2]!.hints).toEqual([
      { en: 'Office jokes', bn: 'Office jokes', hi: 'Office jokes' },
    ]);
    expect(engine.premium).toBe(false);
  });

  it('round-trips through a share link, compressed', async () => {
    const p = pack(40);
    const payload = await encodePackLink(p);
    expect(payload[0]).toBe('z');
    expect(payload).toMatch(/^[A-Za-z0-9_-]+$/);
    expect(await decodePackLink(payload)).toEqual(p);
    expect(packPayloadFrom(`#pack=${payload}`)).toBe(payload);
    expect(packPayloadFrom('#other=1&pack=abc')).toBe('abc');
    expect(packPayloadFrom('#nothing')).toBeNull();
  });

  it('refuses broken, tampered and oversized links without throwing', async () => {
    const payload = await encodePackLink(pack());
    expect(await decodePackLink('')).toBeNull();
    expect(await decodePackLink('x' + payload.slice(1))).toBeNull();
    expect(await decodePackLink(payload.slice(0, 20))).toBeNull();
    expect(await decodePackLink('z%%%')).toBeNull();
    expect(
      await decodePackLink('j' + btoa('{"i":"custom-abc123","n":"x","e":"","w":[]}')),
    ).toBeNull();
    expect(await decodePackLink('z' + 'A'.repeat(70_000))).toBeNull();
    // A deflate "bomb": a tiny link that would unpack to megabytes.
    const huge = new TextEncoder().encode(JSON.stringify({ n: 'x'.repeat(2_000_000) }));
    const reader = new Blob([huge]).stream().pipeThrough(new CompressionStream('deflate-raw'));
    const bomb = new Uint8Array(await new Response(reader).arrayBuffer());
    let bin = '';
    for (const b of bomb) bin += String.fromCharCode(b);
    const link = 'z' + btoa(bin).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
    expect(link.length).toBeLessThan(10_000);
    expect(await decodePackLink(link)).toBeNull();
  });

  it('plays: a game with only a custom pack deals one of its words', () => {
    const custom = toEnginePack(pack());
    // Custom packs may be in one language only, so the built-in language checks do not apply.
    expect(PackSchema.safeParse(custom).success).toBe(true);
    const catalog = catalogFor({ custom: [custom] });
    let s = createGame({ id: 'g', seed: 7, createdAt: 0 });
    const step = (a: Parameters<typeof applyAction>[1]) => {
      const r = applyAction(s, a, { now: 0, catalog });
      if (!r.ok) throw new Error(r.error.code);
      s = r.state;
    };
    step({ type: 'updateSettings', settings: { packIds: [custom.id] } });
    for (const n of ['A', 'B', 'C']) step({ type: 'addPlayer', id: n, name: n });
    step({ type: 'startGame' });
    const cards = ['A', 'B', 'C'].map((id) => viewFor(s, id).me!.card!);
    const word = cards.find((c) => c.kind === 'word');
    expect(word && word.kind === 'word' && custom.words.some((w) => w.en === word.word.en)).toBe(
      true,
    );
    expect(word && word.pack.name.en).toBe('Office jokes');
  });
});
