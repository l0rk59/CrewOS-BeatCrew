// Line icons drawn for BeatCrew (24x24, stroke = currentColor).

const PATHS: Record<string, string> = {
  play: 'M7 4.5v15l12-7.5z',
  pause: 'M7 5h3.5v14H7zM13.5 5H17v14h-3.5z',
  stop: 'M6.5 6.5h11v11h-11z',
  record: 'M12 7a5 5 0 1 0 0 10a5 5 0 0 0 0-10z',
  undo: 'M9 14L4 9l5-5M4 9h10.5a5.5 5.5 0 0 1 0 11H11',
  redo: 'M15 14l5-5-5-5M20 9H9.5a5.5 5.5 0 0 0 0 11H13',
  agents: 'M12 3l1.8 4.2L18 9l-4.2 1.8L12 15l-1.8-4.2L6 9l4.2-1.8zM18.5 14.5l.9 2.1 2.1.9-2.1.9-.9 2.1-.9-2.1-2.1-.9 2.1-.9zM6 15l.7 1.6 1.6.7-1.6.7L6 19.6l-.7-1.6-1.6-.7 1.6-.7z',
  grid: 'M4 4h4v4H4zM10 4h4v4h-4zM16 4h4v4h-4zM4 10h4v4H4zM10 10h4v4h-4zM16 10h4v4h-4zM4 16h4v4H4zM10 16h4v4h-4zM16 16h4v4h-4z',
  piano: 'M3 5h18v14H3zM8 5v8M13 5v8M18 5v8M8 13v6M13 13v6M18 13v6M6.5 5v8h3V5M11.5 5v8h3V5M16.5 5v8h3V5',
  pads: 'M4 4h7v7H4zM13 4h7v7h-7zM4 13h7v7H4zM13 13h7v7h-7z',
  wave: 'M2 12h2l2-6 3 12 3-15 3 18 3-12 2 6 2-3h2',
  sliders: 'M6 3v18M12 3v18M18 3v18M3.5 15h5M9.5 8h5M15.5 13h5',
  timeline: 'M3 6h7v4H3zM11 6h10v4H11zM3 14h12v4H3zM16 14h5v4h-5z',
  folder: 'M3 7a2 2 0 0 1 2-2h4l2 2h8a2 2 0 0 1 2 2v8a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2z',
  settings: 'M12 9a3 3 0 1 0 0 6a3 3 0 0 0 0-6zM19.4 15a1.7 1.7 0 0 0 .3 1.8l.1.1a2 2 0 1 1-2.8 2.8l-.1-.1a1.7 1.7 0 0 0-1.8-.3 1.7 1.7 0 0 0-1 1.5V21a2 2 0 1 1-4 0v-.1A1.7 1.7 0 0 0 9 19.4a1.7 1.7 0 0 0-1.8.3l-.1.1a2 2 0 1 1-2.8-2.8l.1-.1a1.7 1.7 0 0 0 .3-1.8 1.7 1.7 0 0 0-1.5-1H3a2 2 0 1 1 0-4h.1A1.7 1.7 0 0 0 4.6 9a1.7 1.7 0 0 0-.3-1.8l-.1-.1a2 2 0 1 1 2.8-2.8l.1.1a1.7 1.7 0 0 0 1.8.3H9a1.7 1.7 0 0 0 1-1.5V3a2 2 0 1 1 4 0v.1a1.7 1.7 0 0 0 1 1.5 1.7 1.7 0 0 0 1.8-.3l.1-.1a2 2 0 1 1 2.8 2.8l-.1.1a1.7 1.7 0 0 0-.3 1.8V9a1.7 1.7 0 0 0 1.5 1H21a2 2 0 1 1 0 4h-.1a1.7 1.7 0 0 0-1.5 1z',
  plus: 'M12 5v14M5 12h14',
  minus: 'M5 12h14',
  trash: 'M4 7h16M10 11v6M14 11v6M6 7l1 13h10l1-13M9 7V4h6v3',
  copy: 'M9 9h11v11H9zM5 15H4V4h11v1',
  download: 'M12 3v12M7 10l5 5 5-5M4 19h16',
  upload: 'M12 21V9M7 14l5-5 5 5M4 5h16',
  mic: 'M12 3a3 3 0 0 0-3 3v6a3 3 0 0 0 6 0V6a3 3 0 0 0-3-3zM5 11a7 7 0 0 0 14 0M12 18v3',
  scissors: 'M6 7a2.5 2.5 0 1 0 0-.01zM6 17a2.5 2.5 0 1 0 0 .01zM8.2 8.2L20 19M8.2 15.8L20 5',
  wand: 'M4 20L15 9M14 4v3M19 9h-3M17.5 5.5l-2 2M18 14l.6 1.4 1.4.6-1.4.6L18 18l-.6-1.4-1.4-.6 1.4-.6z',
  send: 'M4 12l16-8-6 16-3-7z',
  metronome: 'M9 3h6l4 18H5zM12 8l4 8M7.5 15h9',
  chevronL: 'M15 5l-7 7 7 7',
  chevronR: 'M9 5l7 7-7 7',
  chevronU: 'M5 15l7-7 7 7',
  chevronD: 'M5 9l7 7 7-7',
  lock: 'M7 11V8a5 5 0 0 1 10 0v3M6 11h12v9H6zM12 15v2',
  unlock: 'M7 11V8a5 5 0 0 1 9.9-1M6 11h12v9H6zM12 15v2',
  close: 'M6 6l12 12M18 6L6 18',
  dice: 'M5 4h14a1 1 0 0 1 1 1v14a1 1 0 0 1-1 1H5a1 1 0 0 1-1-1V5a1 1 0 0 1 1-1zM8.5 8.5h.01M15.5 15.5h.01M15.5 8.5h.01M8.5 15.5h.01M12 12h.01',
  reverse: 'M4 12h16M8 8l-4 4 4 4',
  vinyl: 'M12 3a9 9 0 1 0 0 18a9 9 0 0 0 0-18zM12 10a2 2 0 1 0 0 4a2 2 0 0 0 0-4z',
  speaker: 'M4 9h4l5-4v14l-5-4H4zM16 9a4 4 0 0 1 0 6M18.5 6.5a8 8 0 0 1 0 11',
  eraser: 'M20 20H8l-5-5 10-10 8 8-5 5M11 9l6 6',
  pencil: 'M4 20h4L19 9l-4-4L4 16zM13.5 6.5l4 4',
  key: 'M14 10a4 4 0 1 1 0 .01M10.5 13.5L4 20M6 18l2 2M8 16l2 2',
  info: 'M12 3a9 9 0 1 0 0 18a9 9 0 0 0 0-18zM12 11v6M12 7.5v.5',
  bolt: 'M13 3L5 14h6l-1 7 8-11h-6z',
  prev: 'M6 5v14M18 6l-8 6 8 6z',
  next: 'M18 5v14M6 6l8 6-8 6z',
  layers: 'M12 3l9 5-9 5-9-5zM3 13l9 5 9-5',
  menu: 'M4 6h16M4 12h16M4 18h16',
  dots: 'M5 12h.01M12 12h.01M19 12h.01',
};

export function Icon({ name, size }: { name: keyof typeof PATHS | string; size?: number }) {
  const d = PATHS[name] ?? PATHS.info;
  const filled = name === 'play' || name === 'pause' || name === 'stop' || name === 'record';
  return (
    <svg viewBox="0 0 24 24" width={size} height={size} fill={filled ? 'currentColor' : 'none'} stroke="currentColor" strokeWidth={filled ? 0 : 1.8} strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <path d={d} />
    </svg>
  );
}

export function Logo() {
  return (
    <svg viewBox="0 0 64 64" aria-label="BeatCrew">
      <defs>
        <linearGradient id="bc-g" x1="0" y1="0" x2="1" y2="1">
          <stop offset="0" stopColor="#8b6cff" />
          <stop offset="1" stopColor="#2ee6b6" />
        </linearGradient>
      </defs>
      <rect x="4" y="4" width="56" height="56" rx="16" fill="url(#bc-g)" />
      <g fill="#0b0d12">
        <rect x="14" y="30" width="6" height="16" rx="3" />
        <rect x="23" y="20" width="6" height="26" rx="3" />
        <rect x="32" y="14" width="6" height="32" rx="3" />
        <rect x="41" y="24" width="6" height="22" rx="3" />
      </g>
      <circle cx="44" cy="15" r="4" fill="#0b0d12" />
    </svg>
  );
}
