import { DEFAULT_PACKS } from '@lukochuri/content';
import { describe, expect, it } from 'vitest';
import { COUNTRIES, langsFor, useApp } from '../src/store/app';

describe('countries limit the languages', () => {
  it('offers Bangla only in Bangladesh and Hindi only in India', () => {
    expect(langsFor('bd')).toEqual(['bn', 'en']);
    expect(langsFor('in')).toEqual(['hi', 'en']);
    for (const c of COUNTRIES.filter((c) => c !== 'bd' && c !== 'in')) {
      expect(langsFor(c)).toEqual(['en']);
    }
  });

  it('ignores a language the country does not offer, and a new country brings its own', () => {
    const app = useApp.getState();
    app.chooseCountry('ca');
    useApp.getState().setLang('bn');
    useApp.getState().setLang('hi');
    expect(useApp.getState().prefs.lang).toBe('en');
    expect(useApp.getState().draft.settings.packIds).toEqual(DEFAULT_PACKS.en);

    useApp.getState().chooseCountry('in', true);
    expect(useApp.getState().prefs.lang).toBe('hi');
    expect(useApp.getState().notice).toBe('settings.countryChanged');
    useApp.getState().setLang('bn');
    expect(useApp.getState().prefs.lang).toBe('hi');
    useApp.getState().setLang('en');
    expect(useApp.getState().prefs.lang).toBe('en');
  });
});
