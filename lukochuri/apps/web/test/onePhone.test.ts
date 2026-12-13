import { catalogFor, DEFAULT_PACKS } from '@lukochuri/content';
import { applyAction, viewFor, type GameState } from '@lukochuri/engine';
import { describe, expect, it } from 'vitest';
import {
  buildGame,
  checkSetup,
  defaultDraft,
  finalNames,
  isFinalRound,
  nextToReveal,
  nextVoter,
  seated,
  voteOptions,
} from '../src/lib/onePhone';

const catalog = catalogFor();
const NOW = 1_000_000;
const names = ['Rafi', 'তাসনিম', 'Mitu', 'Joy'];

function newGame(seed = 7, voteStyle: 'quick' | 'secret' = 'secret'): GameState {
  const r = buildGame({ ...defaultDraft(DEFAULT_PACKS.bn, 'bn'), voteStyle }, names, catalog, {
    id: 'g',
    seed,
    now: NOW,
  });
  if (!r.ok) throw new Error(r.error.message);
  return r.state;
}

function act(s: GameState, action: Parameters<typeof applyAction>[1]): GameState {
  const r = applyAction(s, action, { now: NOW, catalog });
  if (!r.ok) throw new Error(`${action.type}: ${r.error.code}`);
  return r.state;
}

describe('setup', () => {
  it('starts with four empty seats, the default packs and the chosen card language', () => {
    const d = defaultDraft(DEFAULT_PACKS.bn, 'bn');
    expect(d.names).toHaveLength(4);
    expect(d.settings.packIds).toEqual(DEFAULT_PACKS.bn);
    expect(d.settings.language).toBe('bn');
    expect(d.settings.voteSec).toBe(0);
  });

  it('fills empty names and cleans the rest', () => {
    expect(finalNames(['  Rafi ', '', '<b>Joy</b>'], (n) => `Player ${n}`)).toEqual([
      'Rafi',
      'Player 2',
      'Joy',
    ]);
  });

  it('blocks start below 3 players, above 20, or with no packs', () => {
    const d = defaultDraft(DEFAULT_PACKS.bn, 'bn');
    expect(checkSetup({ ...d, names: ['a', 'b'] }).problem?.key).toBe('setup.needPlayers');
    expect(checkSetup({ ...d, names: Array(21).fill('x') }).problem?.key).toBe('setup.tooMany');
    expect(checkSetup({ ...d, settings: { ...d.settings, packIds: [] } }).problem?.key).toBe(
      'setup.needPacks',
    );
    expect(checkSetup(d).problem).toBeNull();
  });

  it('warns that two imposters need 4 players, but still allows the start', () => {
    const d = defaultDraft(DEFAULT_PACKS.bn, 'bn');
    const dt = {
      ...d,
      settings: { ...d.settings, mode: 'doubleTrouble' as const, imposterCount: 2 as const },
    };
    expect(checkSetup({ ...dt, names: Array(3).fill('x') })).toEqual({
      problem: null,
      warning: 'setup.twoNeed4',
    });
    // Four or five players: allowed, with a note that half of them are imposters.
    expect(checkSetup(dt).warning).toBe('setup.manyImposters');
    expect(checkSetup({ ...dt, names: Array(6).fill('x') }).warning).toBeNull();
    // Three imposters: 6 players at least, a note up to 7, nothing from 8.
    const three = { ...d, settings: { ...d.settings, imposterCount: 3 as const } };
    expect(checkSetup({ ...three, names: Array(5).fill('x') }).warning).toBe('setup.threeNeed6');
    expect(checkSetup({ ...three, names: Array(7).fill('x') }).warning).toBe('setup.manyImposters');
    expect(checkSetup({ ...three, names: Array(8).fill('x') }).warning).toBeNull();
    expect(checkSetup({ ...d, settings: { ...d.settings, mode: 'chaos' } }).warning).toBeNull();
  });

  it('builds a dealt game with the players in seat order', () => {
    const s = newGame();
    expect(s.phase).toBe('reveal');
    expect(s.players.map((p) => p.name)).toEqual(names);
    expect(s.settings.language).toBe('bn');
  });

  it('reports the engine error when the game cannot start', () => {
    const r = buildGame(defaultDraft(DEFAULT_PACKS.bn, 'bn'), ['a', 'b'], catalog, {
      id: 'g',
      seed: 1,
      now: NOW,
    });
    expect(r.ok).toBe(false);
  });
});

describe('who holds the phone', () => {
  it('passes the reveal round the table in seat order, then moves to clues', () => {
    let s = newGame();
    for (const id of ['p1', 'p2', 'p3', 'p4']) {
      expect(nextToReveal(viewFor(s, null))).toBe(id);
      s = act(s, { type: 'revealDone', playerId: id });
    }
    expect(s.phase).toBe('clues');
    expect(nextToReveal(viewFor(s, null))).toBeNull();
  });

  it('collects secret ballots in seat order, never offering a vote for yourself', () => {
    let s = newGame();
    for (const id of ['p1', 'p2', 'p3', 'p4']) s = act(s, { type: 'revealDone', playerId: id });
    s = act(s, { type: 'startDiscussion' });
    s = act(s, { type: 'endDiscussion' });
    const view = viewFor(s, null);
    expect(seated(view)).toEqual(['p1', 'p2', 'p3', 'p4']);
    expect(nextVoter(view)).toBe('p1');
    expect(voteOptions(view, 'p1')).toEqual(['p2', 'p3', 'p4']);
    s = act(s, { type: 'castVote', voterId: 'p1', targetId: 'p2' });
    expect(nextVoter(viewFor(s, null))).toBe('p2');
  });

  it('offers only the tied players in a revote', () => {
    let s = newGame();
    for (const id of ['p1', 'p2', 'p3', 'p4']) s = act(s, { type: 'revealDone', playerId: id });
    s = act(s, { type: 'startDiscussion' });
    s = act(s, { type: 'endDiscussion' });
    for (const [v, t] of [
      ['p1', 'p2'],
      ['p2', 'p1'],
      ['p3', 'p1'],
      ['p4', 'p2'],
    ]) {
      s = act(s, { type: 'castVote', voterId: v!, targetId: t! });
    }
    expect(s.phase).toBe('revote');
    const view = viewFor(s, null);
    expect(voteOptions(view, 'p3').sort()).toEqual(['p1', 'p2']);
    expect(voteOptions(view, 'p1')).toEqual(['p2']);
  });

  it('talking it out has no clue timer and no last round', () => {
    const d = defaultDraft(DEFAULT_PACKS.bn, 'bn');
    expect(d.voteStyle).toBe('quick');
    const s = newGame(7, 'quick');
    expect(s.settings.rounds).toBe('endless');
    expect(s.settings.clueTimerSec).toBe(0);
    expect(newGame(7, 'secret').settings.rounds).toBe(d.settings.rounds);
  });

  it('knows when the last round has been scored', () => {
    const s = newGame();
    const view = viewFor(s, null);
    expect(isFinalRound({ ...view, roundsPlayed: 4 })).toBe(false);
    expect(isFinalRound({ ...view, roundsPlayed: 5 })).toBe(true);
    expect(
      isFinalRound({
        ...view,
        settings: { ...view.settings, rounds: 'endless' },
        roundsPlayed: 99,
      }),
    ).toBe(false);
  });
});
