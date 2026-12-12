import { describe, expect, it } from 'vitest';
import { GAME_SEAT_MS, HOST_GRACE_MS, LOBBY_SEAT_MS, ROOM_TTL_MS } from '../src/core';
import { CLOSE, RATE_LIMIT_PER_SECOND, MAX_MESSAGE_BYTES } from '../src/protocol';
import { imposterOf, startedRoom, TestRoom, toDiscussion, type FakeSocket } from './harness';

describe('creating and joining', () => {
  it('creates a room once; its status follows the game', async () => {
    const room = new TestRoom();
    expect(await room.core.status()).toEqual({
      exists: false,
      full: false,
      started: false,
      players: 0,
    });
    expect(await room.core.create('ABCDE')).toBe(true);
    expect(await room.core.create('ABCDE')).toBe(false);
    expect(await room.core.status()).toEqual({
      exists: true,
      full: false,
      started: false,
      players: 0,
    });
    await room.join('Rafi');
    expect((await room.core.status()).players).toBe(1);
  });

  it('refuses a room that does not exist', async () => {
    const room = new TestRoom();
    const s = await room.join('Rafi');
    expect(s.errors()).toEqual(['ROOM_NOT_FOUND']);
    expect(s.closed?.code).toBe(CLOSE.NOT_FOUND);
  });

  it('welcomes with a seat and a secret token; the first player is host', async () => {
    const room = await new TestRoom().create();
    const a = await room.join('Rafi');
    const b = await room.join('Mitu');
    expect(a.welcome().token).toMatch(/^[0-9a-f]{32}$/);
    expect(a.welcome().token).not.toBe(b.welcome().token);
    expect(a.view().me?.isHost).toBe(true);
    expect(b.view().me?.isHost).toBe(false);
    expect(b.view().players.map((p) => p.name)).toEqual(['Rafi', 'Mitu']);
    // Tokens never reach any view.
    for (const s of [a, b]) {
      const json = JSON.stringify(s.views());
      expect(json).not.toContain(a.welcome().token);
      expect(json).not.toContain(b.welcome().token);
    }
  });

  it('cleans names: HTML stripped, 16 characters, duplicates numbered, empty refused', async () => {
    const room = await new TestRoom().create();
    await room.join('<b>Rafi</b><script>x</script>');
    await room.join('rafi');
    await room.join('A very long name that goes on');
    const bad = await room.join('   ');
    const names = room.record().game.players.map((p) => p.name);
    expect(names[0]).toBe('Rafix');
    expect(names[1]).toBe('rafi');
    expect(names[2]).toHaveLength(16);
    expect(bad.errors()).toEqual(['INVALID_NAME']);
    expect(bad.closed?.code).toBe(CLOSE.INVALID_NAME);
  });

  it('takes at most 20 players', async () => {
    const room = await new TestRoom().create();
    for (let i = 0; i < 20; i++) await room.join(`P${i}`);
    const late = await room.join('Late');
    expect(late.errors()).toEqual(['ROOM_FULL']);
    expect(late.closed?.code).toBe(CLOSE.FULL);
    expect((await room.core.status()).full).toBe(true);
  });

  it('a late joiner watches until the next round', async () => {
    const { room, s } = await startedRoom(3);
    const late = await room.join('Late');
    expect(late.view().me?.spectator).toBe(true);
    expect(late.view().me?.card).toEqual({ kind: 'spectator' });
    expect(s[0]!.view().players.find((p) => p.id === late.id)?.spectator).toBe(true);
  });
});

describe('each socket gets its own view only', () => {
  it('never sends the word to the imposter, or the imposters to anyone, before the result', async () => {
    const { room, s } = await startedRoom(4, ['Rafi', 'তাসনিম', 'Mitu', 'Joy']);
    const record = room.record();
    const word = record.game.round!.word;
    const imposters = record.game.round!.imposterIds;
    for (const x of s) {
      expect(x.view().me?.id).toBe(x.id);
    }
    await toDiscussion(room, s);
    for (const x of s) {
      const all = JSON.stringify(x.sent);
      const isImposter = imposters.includes(x.id);
      if (isImposter) {
        expect(all).not.toContain(word.en);
        expect(all).not.toContain(word.bn);
      } else {
        expect(all).toContain(word.en);
        for (const id of imposters) expect(all).not.toContain(`"imposterIds":["${id}`);
        expect(all).not.toContain('"kind":"imposter"');
      }
      // Nobody else's card is ever in this socket's messages.
      for (const m of x.sent) {
        if (m.t === 'view') expect(m.view.me?.id).toBe(x.id);
      }
    }
  });

  it('sends a refused action back to its sender only', async () => {
    const room = await new TestRoom().create();
    const host = await room.join('Rafi');
    const other = await room.join('Mitu');
    const before = host.sent.length;
    await room.act(other, { type: 'startGame' });
    expect(other.errors()).toEqual(['NOT_ALLOWED']);
    expect(host.sent.length).toBe(before);
  });

  it('includes the server time with every view, for clock skew', async () => {
    const room = await new TestRoom().create();
    const a = await room.join('Rafi');
    const last = a.sent.at(-1);
    expect(last?.t).toBe('view');
    if (last?.t === 'view') expect(last.serverTime).toBe(room.clock);
  });
});

describe('reconnecting', () => {
  it('takes the same seat back with the token, score kept', async () => {
    const { room, s } = await startedRoom(3);
    const [a] = s as [FakeSocket];
    const token = a.welcome().token;
    await room.drop(a);
    expect(s[1]!.view().players.find((p) => p.id === a.id)?.connected).toBe(false);
    const back = await room.join('ignored name', token);
    expect(back.welcome().playerId).toBe(a.id);
    expect(back.view().me?.card).not.toBeNull();
    expect(s[1]!.view().players.find((p) => p.id === a.id)?.connected).toBe(true);
    expect(room.record().game.players).toHaveLength(3);
  });

  it('a second tab with the same token replaces the first, without a disconnect', async () => {
    const room = await new TestRoom().create();
    const a = await room.join('Rafi');
    const b = await room.join('Mitu');
    const tab2 = await room.join('Rafi', a.welcome().token);
    expect(a.closed?.code).toBe(CLOSE.REPLACED);
    // The old tab's close event comes after: the seat stays connected.
    await room.core.onClose(a);
    expect(b.view().players.find((p) => p.id === tab2.id)?.connected).toBe(true);
  });

  it('an unknown token just joins as a new player', async () => {
    const room = await new TestRoom().create();
    await room.join('Rafi');
    const s = await room.join('Mitu', 'f'.repeat(32));
    expect(s.welcome().token).not.toBe('f'.repeat(32));
    expect(room.record().game.players).toHaveLength(2);
  });

  it('keeps working after the room hibernates', async () => {
    const { room, s } = await startedRoom(3);
    room.hibernate();
    await room.act(s[0]!, { type: 'revealDone', playerId: s[0]!.id });
    expect(s[1]!.view().round?.revealedIds).toEqual([s[0]!.id]);
  });
});

describe('host migration', () => {
  it('passes the host on after 30 seconds away, to the longest-connected player', async () => {
    const room = await new TestRoom().create();
    const host = await room.join('Rafi');
    room.clock += 1000;
    const b = await room.join('Mitu');
    room.clock += 1000;
    const c = await room.join('Joy');
    await room.drop(host);
    await room.advance(HOST_GRACE_MS - 1);
    expect(b.view().players.find((p) => p.isHost)?.id).toBe(host.id);
    await room.advance(1);
    expect(b.view().me?.isHost).toBe(true);
    expect(c.view().me?.isHost).toBe(false);
  });

  it('keeps the host when they come back in time', async () => {
    const room = await new TestRoom().create();
    const host = await room.join('Rafi');
    const b = await room.join('Mitu');
    await room.drop(host);
    await room.advance(HOST_GRACE_MS / 2);
    const back = await room.join('Rafi', host.welcome().token);
    await room.advance(HOST_GRACE_MS);
    expect(back.view().me?.isHost).toBe(true);
    expect(b.view().me?.isHost).toBe(false);
  });
});

describe('timers run on the room alarm', () => {
  it('discussion and vote end on their own', async () => {
    const { room, s } = await startedRoom(4);
    await toDiscussion(room, s);
    expect(s[0]!.view().phase).toBe('discussion');
    const ends = s[0]!.view().phaseEndsAt!;
    expect(room.alarm).toBe(ends);
    await room.advance(ends - room.clock - 1);
    expect(s[0]!.view().phase).toBe('discussion');
    await room.advance(1);
    expect(s[0]!.view().phase).toBe('vote');
    // Nobody votes: the vote closes when its timer ends, with no one out.
    await room.advance(60_000);
    expect(s[0]!.view().phase).toBe('result');
    expect(s[0]!.view().round?.outcome?.eliminatedId).toBeNull();
  });

  it('pauses with fewer than 3 connected players, and starts the timer again in full', async () => {
    const { room, s } = await startedRoom(3);
    await toDiscussion(room, s);
    await room.drop(s[2]!);
    expect(s[0]!.view().paused).toBe(true);
    expect(s[0]!.view().phaseEndsAt).toBeNull();
    await room.advance(GAME_SEAT_MS - 1000);
    expect(s[0]!.view().phase).toBe('discussion');
    const back = await room.join('P3', s[2]!.welcome().token);
    expect(back.view().paused).toBe(false);
    expect(back.view().phaseEndsAt).toBe(room.clock + 90_000);
  });
});

describe('a full round over the socket protocol', () => {
  it('reveal, clues, discussion, vote, result, last gasp and the scoreboard', async () => {
    const { room, s } = await startedRoom(4, ['Rafi', 'Tasnim', 'Mitu', 'Joy']);
    const host = s[0]!;
    await toDiscussion(room, s);
    await room.act(host, { type: 'endDiscussion' });
    expect(host.view().phase).toBe('vote');
    const [imp] = imposterOf(s) as [FakeSocket];
    for (const x of s) {
      const target = x === imp ? s.find((y) => y !== imp)! : imp;
      await room.act(x, { type: 'castVote', voterId: x.id, targetId: target.id });
    }
    expect(host.view().phase).toBe('result');
    expect(host.view().round?.outcome?.eliminatedId).toBe(imp.id);
    await room.act(host, { type: 'advance' });
    expect(host.view().phase).toBe('lastGasp');
    expect(imp.view().me?.canGuess).toBe(true);
    await room.act(imp, { type: 'submitLastGasp', guess: 'surely not this' });
    expect(host.view().phase).toBe('scoreboard');
    const scores = Object.fromEntries(host.view().players.map((p) => [p.id, p.score]));
    expect(scores[imp.id]).toBe(0);
    for (const x of s) if (x !== imp) expect(scores[x.id]).toBe(2);
    await room.act(host, { type: 'nextRound' });
    expect(host.view().phase).toBe('reveal');
    expect(host.view().round?.number).toBe(2);
  });
});

describe('leaving', () => {
  it('an imposter leaving mid-round voids it and deals a new one', async () => {
    const { room, s } = await startedRoom(4);
    const [imp] = imposterOf(s) as [FakeSocket];
    await room.act(imp, { type: 'removePlayer', playerId: imp.id });
    expect(imp.closed?.code).toBe(CLOSE.LEFT);
    const v = s.find((x) => x !== imp)!.view();
    expect(v.phase).toBe('reveal');
    expect(v.history.at(-1)?.voided).toBe(true);
    expect(v.players).toHaveLength(3);
    expect(Object.values(room.record().seats)).not.toContain(imp.id);
  });

  it('the host can remove a player; their socket is closed', async () => {
    const room = await new TestRoom().create();
    const host = await room.join('Rafi');
    const b = await room.join('Mitu');
    await room.act(host, { type: 'removePlayer', playerId: b.id });
    expect(b.closed?.code).toBe(CLOSE.REMOVED);
    expect(host.view().players).toHaveLength(1);
  });

  it('gives up a seat after a minute away in the lobby', async () => {
    const room = await new TestRoom().create();
    const host = await room.join('Rafi');
    const b = await room.join('Mitu');
    await room.drop(b);
    await room.advance(LOBBY_SEAT_MS - 1);
    expect(host.view().players).toHaveLength(2);
    await room.advance(1);
    expect(host.view().players).toHaveLength(1);
    // The old token now gives a new seat.
    const again = await room.join('Mitu', b.welcome().token);
    expect(again.id).not.toBe(b.id);
  });

  it('keeps a seat for five minutes once a game is running', async () => {
    const { room, s } = await startedRoom(4);
    await room.drop(s[3]!);
    await room.advance(GAME_SEAT_MS - 1);
    expect(s[0]!.view().players).toHaveLength(4);
    await room.advance(1);
    expect(s[0]!.view().players).toHaveLength(3);
  });

  it('deletes the room when everyone has left, freeing its code', async () => {
    const room = await new TestRoom().create();
    const a = await room.join('Rafi');
    const b = await room.join('Mitu');
    await room.act(a, { type: 'removePlayer', playerId: a.id });
    await room.act(b, { type: 'removePlayer', playerId: b.id });
    expect(room.stored).toBeNull();
    expect((await room.core.status()).exists).toBe(false);
    expect(await room.core.create('ABCDE')).toBe(true);
  });

  it('expires after 2 hours without a message', async () => {
    const room = await new TestRoom().create();
    const a = await room.join('Rafi');
    await room.advance(ROOM_TTL_MS - 1);
    expect(room.stored).not.toBeNull();
    await room.advance(1);
    expect(room.stored).toBeNull();
    expect(a.errors()).toContain('ROOM_EXPIRED');
    expect(a.closed?.code).toBe(CLOSE.EXPIRED);
    expect(room.alarm).toBeNull();
  });

  it('activity keeps the room alive', async () => {
    const room = await new TestRoom().create();
    const a = await room.join('Rafi');
    await room.advance(ROOM_TTL_MS - 1000);
    await room.act(a, { type: 'updateSettings', settings: { rounds: 3 } });
    await room.advance(ROOM_TTL_MS - 1000);
    expect(room.stored).not.toBeNull();
  });
});

describe('message checks', () => {
  async function lobby() {
    const room = await new TestRoom().create();
    const a = await room.join('Rafi');
    return { room, a };
  }

  it(`allows ${RATE_LIMIT_PER_SECOND} messages a second per socket`, async () => {
    const { room, a } = await lobby();
    a.sent = [];
    for (let i = 0; i < 15; i++) await room.send(a, { t: 'ping' });
    expect(a.sent.filter((m) => m.t === 'pong')).toHaveLength(RATE_LIMIT_PER_SECOND);
    expect(a.errors()).toEqual(['RATE_LIMITED']); // said once, not five times
    room.clock += 1000;
    await room.send(a, { t: 'ping' });
    expect(a.sent.at(-1)).toEqual({ t: 'pong' });
  });

  it('refuses bad JSON, unknown messages, extra fields and huge messages', async () => {
    const { room, a } = await lobby();
    await room.send(a, 'not json');
    room.clock += 1000;
    await room.send(a, JSON.stringify({ t: 'hello' }));
    await room.send(a, JSON.stringify({ t: 'action', action: { type: 'startGame', extra: 1 } }));
    await room.send(a, 'x'.repeat(MAX_MESSAGE_BYTES + 1));
    expect(a.errors()).toEqual(['BAD_MESSAGE', 'BAD_MESSAGE', 'BAD_MESSAGE', 'MESSAGE_TOO_BIG']);
  });

  it('refuses the actions only the room may send', async () => {
    const { room, a } = await lobby();
    for (const action of [
      { type: 'addPlayer', id: 'x', name: 'Fake' },
      { type: 'playerDisconnected', playerId: a.id },
      { type: 'timeUp' },
      { type: 'transferHost' },
      { type: 'decideVote', targetId: null },
    ]) {
      room.clock += 200;
      await room.send(a, JSON.stringify({ t: 'action', action }));
    }
    expect(a.errors()).toEqual(Array(5).fill('BAD_MESSAGE'));
    expect(room.record().game.players).toHaveLength(1);
  });

  it('cannot act for another player', async () => {
    const { room, s } = await startedRoom(3);
    await room.act(s[0]!, { type: 'revealDone', playerId: s[1]!.id });
    expect(s[0]!.errors()).toEqual(['NOT_ALLOWED']);
  });

  it('cuts clues to 40 characters and strips HTML', async () => {
    const { room, s } = await startedRoom(3);
    for (const x of s) await room.act(x, { type: 'revealDone', playerId: x.id });
    const speaker = s.find((x) => x.view().me?.isMyTurn)!;
    await room.act(speaker, {
      type: 'submitClue',
      playerId: speaker.id,
      text: '<img src=x onerror=alert(1)>' + 'a'.repeat(60),
    });
    const clue = s[0]!.view().round!.clues[0]!.text!;
    expect(clue).not.toContain('<');
    expect(clue.length).toBeLessThanOrEqual(40);
  });
});
