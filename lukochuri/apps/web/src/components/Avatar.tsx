// Player avatars: the engine hands out twelve names (moon, kite, lantern…); each is drawn here
// as a small glyph on a dark disc. The active or highlighted player gets the lantern ring.

const GLYPHS: Record<string, string> = {
  moon: 'M15.5 4.5a7.5 7.5 0 107 10.2A6 6 0 0115.5 4.5z',
  kite: 'M12 3l6 7-6 9-6-9zM12 3v16M6 10h12M12 19c-1 1.5 0 3 1.5 2.5',
  lantern: 'M10 3h4M9 5h6l1.5 3v8L15 19H9l-1.5-3V8zM7.5 8h9M7.5 16h9M12 19v2',
  boat: 'M3 15h18l-2.5 4.5h-13zM12 4v11M12 5l6 8h-6',
  leaf: 'M5 19c0-8 5-14 14-14 0 9-6 14-14 14zM5 19l7-7',
  star: 'M12 3.5l2.6 5.3 5.9.9-4.25 4.1 1 5.8L12 16.9l-5.25 2.7 1-5.8L3.5 9.7l5.9-.9z',
  drum: 'M5 8c0-1.7 3.1-3 7-3s7 1.3 7 3v8c0 1.7-3.1 3-7 3s-7-1.3-7-3zM5 8c0 1.7 3.1 3 7 3s7-1.3 7-3M8 10.6v8M16 10.6v8',
  fish: 'M3 12c3-4.5 9-6 14-2l3-2.5v9L17 14c-5 4-11 2.5-14-2zM8 11.2v.1',
  shell: 'M12 20L4 10a8 8 0 0116 0zM12 20V6M12 20l-4.5-12M12 20l4.5-12',
  cloud: 'M7 18h10a4 4 0 00.5-8 5.5 5.5 0 00-10.6 1.2A3.4 3.4 0 007 18z',
  flame:
    'M12 21c-3.9 0-6.5-2.6-6.5-6 0-4 3.5-5.5 3.5-9.5 2.5 1.5 3.5 3 3.5 5 1-1 1.5-2 1.5-3.5 2.4 1.9 4.5 4.5 4.5 8 0 3.4-2.6 6-6.5 6z',
  bell: 'M6 16.5V11a6 6 0 0112 0v5.5l1.5 2h-15zM10 20.5a2 2 0 004 0M12 3v2',
};

export function Avatar({
  avatar,
  size = 40,
  ring = false,
  dim = false,
  label,
}: {
  avatar: string;
  size?: number;
  ring?: boolean;
  dim?: boolean;
  label?: string;
}) {
  return (
    <span
      role={label ? 'img' : undefined}
      aria-label={label}
      aria-hidden={label ? undefined : true}
      className={[
        'relative inline-grid shrink-0 place-items-center rounded-full bg-dusk-3 transition-[box-shadow,opacity] duration-300',
        ring ? 'text-lantern shadow-[0_0_0_2px_var(--color-lantern)]' : 'text-mist',
        dim ? 'opacity-40' : '',
      ].join(' ')}
      style={{ width: size, height: size }}
    >
      <svg
        width={size * 0.56}
        height={size * 0.56}
        viewBox="0 0 24 24"
        fill="none"
        stroke="currentColor"
        strokeWidth={1.75}
        strokeLinecap="round"
        strokeLinejoin="round"
      >
        <path d={GLYPHS[avatar] ?? GLYPHS.moon} />
      </svg>
    </span>
  );
}
