// The Lukochuri mascot: a hooded figure in the dark, nothing visible but two eyes.
// Moods move only the eyes: idle (blinks), peek (glance to the side), sly (half-closed),
// caught (wide).

export type Mood = 'idle' | 'peek' | 'sly' | 'caught';

export function Mascot({
  size = 120,
  mood = 'idle',
  className = '',
  tone = 'dark',
}: {
  size?: number;
  mood?: Mood;
  className?: string;
  /** 'light' draws the hood dark-on-lantern for the imposter card. */
  tone?: 'dark' | 'light';
}) {
  const hood = tone === 'light' ? '#2a1a02' : '#2c2a40';
  const fold = tone === 'light' ? '#3d2604' : '#3a3753';
  const face = tone === 'light' ? '#120b01' : '#0a0910';
  const eye = tone === 'light' ? '#ffd27a' : '#ffb321';
  const dx = mood === 'peek' ? 3.2 : 0;
  const ry = mood === 'sly' ? 1.6 : mood === 'caught' ? 4.6 : 3.4;
  const rx = mood === 'caught' ? 3.6 : 3;
  return (
    <svg
      width={size}
      height={size}
      viewBox="0 0 100 100"
      className={className}
      aria-hidden="true"
      focusable="false"
    >
      {/* Cloak and hood: one silhouette with a peaked top and wide shoulders. */}
      <path
        d="M50 6c-6 6-21 16-25 36-2 11-1 20-6 30-3 6-8 10-8 14 0 6 17 9 39 9s39-3 39-9c0-4-5-8-8-14-5-10-4-19-6-30C71 22 56 12 50 6z"
        fill={hood}
      />
      <path
        d="M50 6c-2 8-3 18-2 27"
        stroke={fold}
        strokeWidth="2.5"
        strokeLinecap="round"
        fill="none"
      />
      <path
        d="M28 80c6 4 13 6 22 6s16-2 22-6"
        stroke={fold}
        strokeWidth="2.5"
        strokeLinecap="round"
        fill="none"
      />
      {/* The dark opening of the hood. */}
      <ellipse cx="50" cy="48" rx="17" ry="19" fill={face} />
      <g className="mascot-eyes">
        <ellipse cx={43 + dx} cy="48" rx={rx} ry={ry} fill={eye} />
        <ellipse cx={57 + dx} cy="48" rx={rx} ry={ry} fill={eye} />
      </g>
    </svg>
  );
}
