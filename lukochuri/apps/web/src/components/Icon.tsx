// Lukochuri's own line icons: 24px grid, 1.75 stroke, round caps. No icon font, no emoji.

import type { SVGProps } from 'react';

const PATHS = {
  close: 'M6 6l12 12M18 6L6 18',
  share: 'M12 4v11M7.5 8.5L12 4l4.5 4.5M5 13v5a2 2 0 002 2h10a2 2 0 002-2v-5',
  copy: 'M9 9h10v11H9zM15 9V5a1 1 0 00-1-1H6a1 1 0 00-1 1v10a1 1 0 001 1h3',
  link: 'M10 14a4 4 0 005.7 0l3-3a4 4 0 00-5.7-5.7l-1 1M14 10a4 4 0 00-5.7 0l-3 3a4 4 0 005.7 5.7l1-1',
  crown: 'M4 18h16M5 15L4 7l5 4 3-6 3 6 5-4-1 8z',
  door: 'M14 4H7a1 1 0 00-1 1v14a1 1 0 001 1h7M10 12h10M17 9l3 3-3 3',
  chat: 'M5 5h14a1 1 0 011 1v9a1 1 0 01-1 1h-8l-5 4v-4H5a1 1 0 01-1-1V6a1 1 0 011-1z',
  plus: 'M12 5v14M5 12h14',
  minus: 'M5 12h14',
  check: 'M5 12.5l4.5 4.5L19 7',
  back: 'M15 5l-7 7 7 7',
  forward: 'M9 5l7 7-7 7',
  trash: 'M4 7h16M10 11v6M14 11v6M6 7l1 12a2 2 0 002 2h6a2 2 0 002-2l1-12M9 7V4h6v3',
  users:
    'M16 20v-1.5a3.5 3.5 0 00-3.5-3.5h-5A3.5 3.5 0 004 18.5V20M10 11a3.5 3.5 0 100-7 3.5 3.5 0 000 7zM20 20v-1.5a3.5 3.5 0 00-2.5-3.35M15.5 4.2a3.5 3.5 0 010 6.6',
  phone: 'M8 3h8a2 2 0 012 2v14a2 2 0 01-2 2H8a2 2 0 01-2-2V5a2 2 0 012-2zM11 17.5h2',
  globe:
    'M12 21a9 9 0 100-18 9 9 0 000 18zM3.5 9h17M3.5 15h17M12 3c2.5 2.6 3.5 5.6 3.5 9s-1 6.4-3.5 9c-2.5-2.6-3.5-5.6-3.5-9s1-6.4 3.5-9z',
  eye: 'M2.5 12S6 5.5 12 5.5 21.5 12 21.5 12 18 18.5 12 18.5 2.5 12 2.5 12zM12 15a3 3 0 100-6 3 3 0 000 6z',
  hand: 'M8 13V5.5a1.5 1.5 0 013 0V11m0-6.5V4a1.5 1.5 0 013 0v7m0-5.5a1.5 1.5 0 013 0V13m0-4.5a1.5 1.5 0 013 0V15a6 6 0 01-6 6h-1.6a6 6 0 01-4.6-2.2L4.4 15a1.6 1.6 0 012.4-2.1L8 14',
  ballot: 'M4 11h16v9H4zM8 11V4h8v7M10 7.5l1.5 1.5L14 6.5',
  save: 'M5 4h11l3 3v13H5zM8 4v5h7V4M8 20v-6h8v6',
  sliders: 'M4 7h10M18 7h2M4 17h4M12 17h8M14 4v6M8 14v6',
  pass: 'M7 7h11l-3-3M17 17H6l3 3',
  trophy: 'M8 4h8v5a4 4 0 01-8 0V4zM8 6H5a2 2 0 002 4M16 6h3a2 2 0 01-2 4M12 13v4M8.5 20h7M10 17h4',
  mask: 'M4 8c3-2 13-2 16 0 0 6-3 10-8 10S4 14 4 8zM8.5 11.5c1-.8 2-.8 3 0M12.5 11.5c1-.8 2-.8 3 0',
  spark: 'M12 3v4M12 17v4M3 12h4M17 12h4M6 6l2.5 2.5M15.5 15.5L18 18M6 18l2.5-2.5M15.5 8.5L18 6',
  play: 'M8 5.5v13l10.5-6.5z',
  home: 'M4 11l8-7 8 7M6 9.5V20h12V9.5',
  timer: 'M12 21a8 8 0 100-16 8 8 0 000 16zM12 9v4l2.5 2M9.5 2.5h5',
} as const;

export type IconName = keyof typeof PATHS;

export function Icon({
  name,
  size = 22,
  ...rest
}: { name: IconName; size?: number } & SVGProps<SVGSVGElement>) {
  return (
    <svg
      width={size}
      height={size}
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth={1.75}
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
      focusable="false"
      {...rest}
    >
      <path d={PATHS[name]} />
    </svg>
  );
}
