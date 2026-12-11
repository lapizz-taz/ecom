// Sound and touch feedback. Every sound is made here with the Web Audio API (oscillators and a
// little noise): no audio files, nothing copied. Both respect Settings → Sound / Vibration, and
// sound waits for the first tap (browsers keep audio locked until then).

import { useApp } from '../store/app';

export type Sound =
  | 'tap'
  | 'peek'
  | 'pass'
  | 'tick'
  | 'chime'
  | 'vote'
  | 'drum'
  | 'caught'
  | 'escaped'
  | 'right'
  | 'wrong'
  | 'fanfare';

let ctx: AudioContext | null = null;

function audio(): AudioContext | null {
  if (typeof window === 'undefined' || !('AudioContext' in window)) return null;
  ctx ??= new AudioContext();
  if (ctx.state === 'suspended') void ctx.resume();
  return ctx;
}

/** Call from the first user gesture so later sounds can play. */
export function unlockAudio() {
  if (useApp.getState().prefs.sound) audio();
}

interface Note {
  freq: number;
  at?: number;
  dur: number;
  type?: OscillatorType;
  gain?: number;
  slideTo?: number;
}

function tone(c: AudioContext, out: AudioNode, n: Note) {
  const t0 = c.currentTime + (n.at ?? 0);
  const osc = c.createOscillator();
  const g = c.createGain();
  osc.type = n.type ?? 'sine';
  osc.frequency.setValueAtTime(n.freq, t0);
  if (n.slideTo) osc.frequency.exponentialRampToValueAtTime(n.slideTo, t0 + n.dur);
  const peak = n.gain ?? 0.2;
  g.gain.setValueAtTime(0.0001, t0);
  g.gain.exponentialRampToValueAtTime(peak, t0 + 0.012);
  g.gain.exponentialRampToValueAtTime(0.0001, t0 + n.dur);
  osc.connect(g).connect(out);
  osc.start(t0);
  osc.stop(t0 + n.dur + 0.05);
}

function noise(
  c: AudioContext,
  out: AudioNode,
  at: number,
  dur: number,
  gain: number,
  cutoff: number,
) {
  const t0 = c.currentTime + at;
  const buffer = c.createBuffer(1, Math.ceil(c.sampleRate * dur), c.sampleRate);
  const data = buffer.getChannelData(0);
  for (let i = 0; i < data.length; i++) data[i] = Math.random() * 2 - 1;
  const src = c.createBufferSource();
  src.buffer = buffer;
  const filter = c.createBiquadFilter();
  filter.type = 'lowpass';
  filter.frequency.value = cutoff;
  const g = c.createGain();
  g.gain.setValueAtTime(gain, t0);
  g.gain.exponentialRampToValueAtTime(0.0001, t0 + dur);
  src.connect(filter).connect(g).connect(out);
  src.start(t0);
}

// Notes (Hz): a pentatonic set that sounds friendly together.
const C5 = 523.25,
  D5 = 587.33,
  E5 = 659.25,
  G5 = 783.99,
  A5 = 880,
  C6 = 1046.5;

const SOUNDS: Record<Sound, (c: AudioContext, out: AudioNode) => void> = {
  tap: (c, o) => tone(c, o, { freq: 720, dur: 0.05, gain: 0.08 }),
  peek: (c, o) => noise(c, o, 0, 0.14, 0.12, 1800),
  pass: (c, o) => {
    tone(c, o, { freq: E5, dur: 0.09, gain: 0.12, type: 'triangle' });
    tone(c, o, { freq: A5, at: 0.08, dur: 0.12, gain: 0.12, type: 'triangle' });
  },
  tick: (c, o) => tone(c, o, { freq: 1200, dur: 0.035, gain: 0.06, type: 'square' }),
  chime: (c, o) => {
    [C5, E5, G5].forEach((f, i) =>
      tone(c, o, { freq: f, at: i * 0.07, dur: 0.35, gain: 0.1, type: 'triangle' }),
    );
  },
  vote: (c, o) => {
    tone(c, o, { freq: 220, dur: 0.12, gain: 0.22, slideTo: 140 });
    noise(c, o, 0, 0.05, 0.08, 900);
  },
  drum: (c, o) => {
    for (let i = 0; i < 6; i++) noise(c, o, i * 0.07, 0.06, 0.05 + i * 0.02, 600);
    tone(c, o, { freq: 90, at: 0.45, dur: 0.4, gain: 0.35, slideTo: 50 });
  },
  caught: (c, o) => {
    [C5, E5, G5, C6].forEach((f, i) =>
      tone(c, o, {
        freq: f,
        at: i * 0.09,
        dur: 0.3 + (i === 3 ? 0.3 : 0),
        gain: 0.13,
        type: 'triangle',
      }),
    );
  },
  escaped: (c, o) => {
    tone(c, o, { freq: G5, dur: 0.22, gain: 0.12, type: 'triangle', slideTo: E5 });
    tone(c, o, { freq: E5, at: 0.22, dur: 0.5, gain: 0.12, type: 'triangle', slideTo: C5 * 0.75 });
  },
  right: (c, o) => {
    tone(c, o, { freq: D5, dur: 0.12, gain: 0.12, type: 'triangle' });
    tone(c, o, { freq: A5, at: 0.1, dur: 0.3, gain: 0.12, type: 'triangle' });
  },
  wrong: (c, o) => tone(c, o, { freq: 240, dur: 0.35, gain: 0.14, type: 'sawtooth', slideTo: 120 }),
  fanfare: (c, o) => {
    [C5, E5, G5, E5, G5, C6].forEach((f, i) =>
      tone(c, o, {
        freq: f,
        at: i * 0.11,
        dur: i === 5 ? 0.7 : 0.18,
        gain: 0.12,
        type: 'triangle',
      }),
    );
  },
};

export function play(sound: Sound) {
  if (!useApp.getState().prefs.sound) return;
  const c = audio();
  if (!c || c.state !== 'running') return;
  const master = c.createGain();
  master.gain.value = 0.9;
  master.connect(c.destination);
  try {
    SOUNDS[sound](c, master);
  } catch {
    // A sound is never worth an error.
  }
}

const PATTERNS = {
  tap: 10,
  peek: 18,
  tick: 8,
  confirm: [14, 40, 14],
  reveal: [30, 60, 90],
  win: [40, 50, 40, 50, 120],
} as const;

export type Buzz = keyof typeof PATTERNS;

export function buzz(kind: Buzz) {
  if (!useApp.getState().prefs.vibration) return;
  if (typeof navigator === 'undefined' || !('vibrate' in navigator)) return;
  try {
    navigator.vibrate(PATTERNS[kind] as number | number[]);
  } catch {
    // Some browsers refuse vibrate without a gesture; that's fine.
  }
}

/** Both at once, the usual case. */
export function feedback(sound: Sound, kind: Buzz = 'tap') {
  play(sound);
  buzz(kind);
}
