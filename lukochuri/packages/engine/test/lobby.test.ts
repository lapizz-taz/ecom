import { describe, expect, it } from 'vitest';
import { applyAction, AVATARS, createGame, viewFor, type Action } from '../src';
import { act, catalog, fail, lobby, NAMES, run, T0 } from './helpers';

describe('lobby', () => {
  it('creates an empty game with default settings', () => {
    const s = createGame({ id: 'x', seed: 1 });
    expect(s.phase).toBe('lobby');
    expect(s.players).toEqual([]);
    expect(s.createdAt).toBe(0);
    expect(
      createGame({ id: 'x', seed: 1, settings: { mode: 'party' as never } }).settings.mode,
    ).toBe('classic');
  });

  it('makes the first player host and gives everyone an avatar', () => {
    const s = lobby(3);
    expect(s.players.map((p) => p.isHost)).toEqual([true, false, false]);
    expect(new Set(s.players.map((p) => p.avatar)).size).toBe(3);
    const chosen = act(s, { type: 'addPlayer', id: 'p9', name: 'Zed', avatar: 'boat' });
    expect(chosen.players.at(-1)?.avatar).toBe('boat');
    const odd = act(s, { type: 'addPlayer', id: 'p8', name: 'Yan', avatar: 'unicorn' });
    expect(AVATARS).toContain(odd.players.at(-1)?.avatar);
  });

  it('cleans names, numbers duplicates and keeps Bangla names', () => {
    let s = lobby(1);
    s = act(s, { type: 'addPlayer', id: 'b', name: 'ana' });
    s = act(s, { type: 'addPlayer', id: 'c', name: 'Ana' });
    s = act(s, { type: 'addPlayer', id: 'd', name: '<i>Rafi</i>' });
    s = act(s, { type: 'addPlayer', id: 'e', name: 'তাসনিম' });
    s = act(s, { type: 'addPlayer', id: 'f', name: 'Abcdefghijklmnopqrstuvwxyz' });
    s = act(s, { type: 'addPlayer', id: 'g', name: 'Abcdefghijklmnop' });
    expect(s.players.map((p) => p.name)).toEqual([
      'Ana',
      'ana 2',
      'Ana 3',
      'Rafi',
      'তাসনিম',
      'Abcdefghijklmnop',
      'Abcdefghijklmn 2',
    ]);
    expect(fail(s, { type: 'addPlayer', id: 'h', name: '   ' }).code).toBe('INVALID_NAME');
    expect(fail(s, { type: 'addPlayer', id: 'h', name: '<b></b>' }).code).toBe('INVALID_NAME');
  });

  it('rejects duplicate ids, missing ids and a 21st player', () => {
    let s = lobby(20);
    expect(fail(s, { type: 'addPlayer', id: 'p1', name: 'Again' }).code).toBe('DUPLICATE_ID');
    expect(fail(s, { type: 'addPlayer', id: 'p21', name: 'Late' }).code).toBe('ROOM_FULL');
    s = lobby(1);
    expect(fail(s, { type: 'addPlayer', id: '', name: 'Nobody' }).code).toBe('INVALID_ACTION');
  });

  it('only the host (or the system) adds players, changes settings and starts', () => {
    const s = lobby(3);
    const asGuest = { actorId: 'p2' };
    expect(fail(s, { type: 'addPlayer', id: 'x', name: 'X' }, asGuest).code).toBe('NOT_ALLOWED');
    expect(fail(s, { type: 'updateSettings', settings: { rounds: 3 } }, asGuest).code).toBe(
      'NOT_ALLOWED',
    );
    expect(fail(s, { type: 'startGame' }, asGuest).code).toBe('NOT_ALLOWED');
    expect(act(s, { type: 'startGame' }, { actorId: 'p1' }).phase).toBe('reveal');
    expect(fail(s, { type: 'startGame' }, { actorId: 'ghost' }).code).toBe('NOT_ALLOWED');
  });

  it('updates settings in the lobby only, with validation', () => {
    const s = lobby(3);
    const changed = act(s, { type: 'updateSettings', settings: { mode: 'easy', rounds: 3 } });
    expect(changed.settings).toMatchObject({ mode: 'easy', hint: 'vague', rounds: 3 });
    expect(fail(s, { type: 'updateSettings', settings: { clueRounds: 9 as never } }).code).toBe(
      'INVALID_SETTINGS',
    );
    const started = act(s, { type: 'startGame' });
    expect(fail(started, { type: 'updateSettings', settings: { rounds: 3 } }).code).toBe(
      'WRONG_PHASE',
    );
  });

  it('renames: yourself, or anyone as host', () => {
    let s = lobby(3);
    s = act(s, { type: 'renamePlayer', playerId: 'p2', name: 'Bobby' }, { actorId: 'p2' });
    s = act(s, { type: 'renamePlayer', playerId: 'p3', name: 'bobby' }, { actorId: 'p1' });
    expect(s.players.map((p) => p.name)).toEqual(['Ana', 'Bobby', 'bobby 2']);
    expect(
      fail(s, { type: 'renamePlayer', playerId: 'p1', name: 'X' }, { actorId: 'p2' }).code,
    ).toBe('NOT_ALLOWED');
    expect(fail(s, { type: 'renamePlayer', playerId: 'zz', name: 'X' }).code).toBe(
      'UNKNOWN_PLAYER',
    );
    expect(fail(s, { type: 'renamePlayer', playerId: 'p1', name: '' }).code).toBe('INVALID_NAME');
    expect(fail(s, { type: 'renamePlayer', playerId: 5 as never, name: 'X' }).code).toBe(
      'INVALID_ACTION',
    );
    expect(act(s, { type: 'renamePlayer', playerId: 'p2', name: 'Bobby' }).players[1]?.name).toBe(
      'Bobby',
    );
  });

  it('removes players; the host passes to the longest-connected player', () => {
    let s = lobby(4);
    s = act(s, { type: 'playerDisconnected', playerId: 'p2' });
    s = act(s, { type: 'removePlayer', playerId: 'p1' }, { actorId: 'p1' });
    expect(s.players.find((p) => p.isHost)?.id).toBe('p3');
    expect(fail(s, { type: 'removePlayer', playerId: 'p4' }, { actorId: 'p2' }).code).toBe(
      'NOT_ALLOWED',
    );
    expect(fail(s, { type: 'removePlayer', playerId: 'nope' }).code).toBe('UNKNOWN_PLAYER');
    expect(fail(s, { type: 'removePlayer', playerId: 3 as never }).code).toBe('INVALID_ACTION');
    s = act(s, { type: 'removePlayer', playerId: 'p4' }, { actorId: 'p3' });
    expect(s.players.map((p) => p.id)).toEqual(['p2', 'p3']);
  });

  it('removing everyone leaves an empty lobby', () => {
    let s = lobby(2);
    s = act(s, { type: 'removePlayer', playerId: 'p1' });
    s = act(s, { type: 'removePlayer', playerId: 'p2' });
    expect(s.players).toEqual([]);
    expect(s.phase).toBe('lobby');
  });

  it('transfers host explicitly, or automatically by the system', () => {
    let s = lobby(4);
    s = act(s, { type: 'transferHost', playerId: 'p3' }, { actorId: 'p1' });
    expect(s.players.find((p) => p.isHost)?.id).toBe('p3');
    expect(fail(s, { type: 'transferHost', playerId: 'p2' }, { actorId: 'p1' }).code).toBe(
      'NOT_ALLOWED',
    );
    expect(fail(s, { type: 'transferHost', playerId: 'zz' }).code).toBe('UNKNOWN_PLAYER');
    expect(fail(s, { type: 'transferHost' }, { actorId: 'p3' }).code).toBe('NOT_ALLOWED');
    // p1 reconnects later than everyone, so the system picks p2 (longest connected, not host).
    s = act(s, { type: 'playerDisconnected', playerId: 'p1' });
    s = act(s, { type: 'playerReconnected', playerId: 'p1' }, { now: T0 + 5000 });
    s = act(s, { type: 'transferHost' });
    expect(s.players.find((p) => p.isHost)?.id).toBe('p2');
  });

  it('checks the start conditions', () => {
    expect(fail(lobby(2), { type: 'startGame' }).code).toBe('NOT_ENOUGH_PLAYERS');
    expect(fail(lobby(3), { type: 'startGame' }, { catalog: undefined }).code).toBe('NO_CATALOG');
    const noPacks = act(lobby(3), { type: 'updateSettings', settings: { packIds: [] } });
    expect(fail(noPacks, { type: 'startGame' }).code).toBe('NO_WORDS');
    const unknown = act(lobby(3), { type: 'updateSettings', settings: { packIds: ['nope'] } });
    expect(fail(unknown, { type: 'startGame' }).code).toBe('NO_WORDS');
    let three = lobby(3);
    three = act(three, { type: 'playerDisconnected', playerId: 'p3' });
    expect(fail(three, { type: 'startGame' }).code).toBe('NOT_ENOUGH_PLAYERS');
  });

  it('never throws on garbage input', () => {
    const s = lobby(3);
    const garbage = [
      null,
      undefined,
      42,
      'startGame',
      {},
      { type: 'explode' },
    ] as unknown as Action[];
    for (const a of garbage) {
      const r = applyAction(s, a, { now: T0, catalog });
      expect(r.ok).toBe(false);
    }
    expect(applyAction(s, { type: 'startGame' }, null as never).ok).toBe(false);
    expect(run(s, { type: 'castVote', voterId: 'p1', targetId: 'p2' }).ok).toBe(false);
  });

  it('does not change the input state', () => {
    const s = lobby(3);
    const before = JSON.stringify(s);
    act(s, { type: 'startGame' });
    act(s, { type: 'addPlayer', id: 'x', name: 'X' });
    expect(JSON.stringify(s)).toBe(before);
  });

  it('shows the lobby to everyone', () => {
    const v = viewFor(lobby(3), 'p2');
    expect(v.players.map((p) => p.name)).toEqual(NAMES.slice(0, 3));
    expect(v.me).toMatchObject({ id: 'p2', isHost: false, card: null });
    expect(v.round).toBeNull();
    expect(viewFor(lobby(3), 'stranger').me).toBeNull();
  });
});
