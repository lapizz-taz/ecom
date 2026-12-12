import { describe, expect, it } from 'vitest';
import { applySettingsPatch, defaultSettings, MODE_PRESETS, MODES } from '../src';

describe('settings', () => {
  it('has the documented defaults', () => {
    const s = defaultSettings(false);
    expect(s).toMatchObject({
      mode: 'classic',
      imposterCount: 1,
      clueRounds: 2,
      clueTimerSec: 0,
      discussionSec: 90,
      voteSec: 0,
      hint: 'off',
      imposterNeverFirst: true,
      imposterTeam: true,
      lastGasp: true,
      rounds: 5,
      language: 'en',
    });
    expect(defaultSettings(true).voteSec).toBe(60);
  });

  it('applies a mode preset, then the other fields of the patch', () => {
    const base = defaultSettings(false);
    const easy = applySettingsPatch(base, { mode: 'easy' }, false);
    expect(easy.ok && easy.settings.hint).toBe('vague');
    const strong = applySettingsPatch(base, { mode: 'easy', hint: 'strong' }, false);
    expect(strong.ok && strong.settings.hint).toBe('strong');
    const dt = applySettingsPatch(base, { mode: 'doubleTrouble' }, false);
    expect(dt.ok && dt.settings.imposterCount).toBe(2);
    for (const mode of MODES) expect(MODE_PRESETS[mode]).toBeDefined();
  });

  it('allows Ghost Round only online', () => {
    const base = defaultSettings(false);
    expect(applySettingsPatch(base, { mode: 'ghostRound' }, false).ok).toBe(false);
    expect(applySettingsPatch(base, { mode: 'ghostRound' }, true).ok).toBe(true);
  });

  it('rejects bad values', () => {
    const base = defaultSettings(false);
    const bad: unknown[] = [
      null,
      [],
      'x',
      { mode: 'party' },
      { clueRounds: 4 },
      { clueTimerSec: 20 },
      { discussionSec: 30 },
      { hint: 'loud' },
      { rounds: 0 },
      { rounds: 2.5 },
      { rounds: 51 },
      { rounds: 'forever' },
      { packIds: 'x' },
      { packIds: [1] },
      { packIds: [''] },
      { colour: 'red' },
      { lastGasp: 'yes' },
    ];
    for (const patch of bad) expect(applySettingsPatch(base, patch, false).ok).toBe(false);
  });

  it('accepts endless, any round count up to 50, and de-duplicates packs', () => {
    const base = defaultSettings(false);
    const r = applySettingsPatch(base, { rounds: 'endless', packIds: ['a', 'a', 'b'] }, false);
    expect(r.ok && r.settings.rounds).toBe('endless');
    expect(r.ok && r.settings.packIds).toEqual(['a', 'b']);
    const n = applySettingsPatch(base, { rounds: 10, language: 'hi' }, false);
    expect(n.ok && n.settings.rounds).toBe(10);
    expect(base.packIds).toEqual([]);
  });
});
