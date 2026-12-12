import { describe, expect, it } from 'vitest';
import type { CustomPack } from '@lukochuri/content';
import { MAX_MESSAGE_BYTES, MAX_PACK_BYTES, MAX_ROOM_PACKS } from '../src/protocol';
import { TestRoom } from './harness';

function customPack(id: string, words = 6, long = 0): CustomPack {
  return {
    id,
    name: `Pack ${id.slice(-2)}`,
    emoji: '🎈',
    words: Array.from({ length: words }, (_, i) => ({
      en: `Word ${id.slice(-2)} ${i}${'x'.repeat(long)}`.slice(0, 40),
      bn: '',
      close: '',
      hint: long ? 'h'.repeat(40) : '',
    })),
  };
}

async function lobby() {
  const room = await new TestRoom().create();
  const host = await room.join('Rafi');
  const b = await room.join('Mitu');
  const c = await room.join('Joy');
  return { room, host, b, c };
}

describe('custom packs in a room', () => {
  it('the host shares a pack; everyone sees its name, nobody gets its words', async () => {
    const { room, host, b } = await lobby();
    await room.send(host, { t: 'pack', pack: customPack('custom-aaaa01') });
    const last = b.sent.at(-1);
    expect(last?.t === 'view' && last.packs).toEqual([
      { id: 'custom-aaaa01', name: 'Pack 01', emoji: '🎈', words: 6 },
    ]);
    expect(JSON.stringify(b.sent)).not.toContain('Word 01');
  });

  it('a round is dealt from the custom pack alone', async () => {
    const { room, host, b, c } = await lobby();
    await room.send(host, { t: 'pack', pack: customPack('custom-aaaa01') });
    await room.act(host, { type: 'updateSettings', settings: { packIds: ['custom-aaaa01'] } });
    await room.act(host, { type: 'startGame' });
    const cards = [host, b, c].map((s) => s.view().me!.card!);
    const word = cards.find((x) => x.kind === 'word');
    expect(word?.kind === 'word' && word.word.en).toMatch(/^Word 01 \d$/);
    expect(cards.filter((x) => x.kind === 'imposter')).toHaveLength(1);
    // Kept in storage: a room that hibernates still has it.
    room.hibernate();
    expect(room.record().packs?.map((p) => p.id)).toEqual(['custom-aaaa01']);
  });

  it('only the host, only before the game, only valid packs', async () => {
    const { room, host, b } = await lobby();
    await room.send(b, { t: 'pack', pack: customPack('custom-bbbb01') });
    await room.send(host, { t: 'pack', pack: { ...customPack('custom-bbbb02'), words: [] } });
    await room.send(host, { t: 'pack', pack: { ...customPack('custom-bbbb03'), id: 'animals' } });
    await room.act(host, { type: 'startGame' });
    await room.send(host, { t: 'pack', pack: customPack('custom-bbbb04') });
    expect(b.errors()).toEqual(['PACK_REFUSED']);
    expect(host.errors()).toEqual(['PACK_REFUSED', 'PACK_REFUSED', 'PACK_REFUSED']);
    expect(room.record().packs ?? []).toEqual([]);
  });

  it(`keeps ${MAX_ROOM_PACKS}; a pack not in use makes room, the same id replaces`, async () => {
    const { room, host } = await lobby();
    for (const n of [1, 2, 3]) {
      await room.send(host, { t: 'pack', pack: customPack(`custom-cccc0${n}`) });
      room.clock += 1000;
    }
    const ids = () => room.record().packs!.map((p) => p.id);
    await room.act(host, {
      type: 'updateSettings',
      settings: { packIds: ['custom-cccc01', 'custom-cccc03'] },
    });
    await room.send(host, { t: 'pack', pack: customPack('custom-cccc04') });
    expect(ids()).toEqual(['custom-cccc01', 'custom-cccc03', 'custom-cccc04']);
    await room.act(host, {
      type: 'updateSettings',
      settings: { packIds: ['custom-cccc01', 'custom-cccc03', 'custom-cccc04'] },
    });
    room.clock += 1000;
    await room.send(host, { t: 'pack', pack: customPack('custom-cccc05') });
    expect(host.errors()).toEqual(['PACK_LIMIT']);
    await room.send(host, { t: 'pack', pack: { ...customPack('custom-cccc01'), name: 'Renamed' } });
    expect(room.record().packs!.find((p) => p.id === 'custom-cccc01')!.name).toBe('Renamed');
  });

  it('a pack message may be bigger than other messages, up to its own limit', async () => {
    const { room, host } = await lobby();
    const big = JSON.stringify({ t: 'pack', pack: customPack('custom-dddd01', 150, 40) });
    expect(big.length).toBeGreaterThan(MAX_MESSAGE_BYTES);
    expect(big.length).toBeLessThan(MAX_PACK_BYTES);
    await room.send(host, big);
    expect(room.record().packs).toHaveLength(1);
    room.clock += 1000;
    // Anything else that big is still refused, and so is a pack past the limit.
    await room.send(host, JSON.stringify({ t: 'ping', pad: 'x'.repeat(MAX_MESSAGE_BYTES) }));
    await room.send(host, `{"t":"pack","pack":"${'x'.repeat(MAX_PACK_BYTES)}"}`);
    expect(host.errors()).toEqual(['MESSAGE_TOO_BIG', 'MESSAGE_TOO_BIG']);
  });
});
