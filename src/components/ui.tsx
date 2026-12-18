// Shared DRAFTLE UI pieces: pixel icons, club crests, wordmark, sprites.
import Link from 'next/link';

const ICONS: Record<string, string[]> = {
  plus: ['...#...', '...#...', '...#...', '#######', '...#...', '...#...', '...#...'],
  arrow: ['...#...', '....#..', '.....#.', '#######', '.....#.', '....#..', '...#...'],
  back: ['...#...', '..#....', '.#.....', '#######', '.#.....', '..#....', '...#...'],
  hash: ['.#...#.', '#######', '.#...#.', '.#...#.', '.#...#.', '#######', '.#...#.'],
  user: ['..###..', '..###..', '..###..', '.......', '.#####.', '#######', '#######'],
  check: ['.......', '......#', '.....##', '#...##.', '##.##..', '.###...', '..#....'],
  play: ['.#.....', '.##....', '.###...', '.####..', '.###...', '.##....', '.#.....'],
  pause: ['.##.##.', '.##.##.', '.##.##.', '.##.##.', '.##.##.', '.##.##.', '.##.##.'],
  clock: ['.#####.', '#..#..#', '#..#..#', '#..##.#', '#.....#', '#.....#', '.#####.'],
  share: ['...#...', '..###..', '.#.#.#.', '...#...', '#..#..#', '#.....#', '#######'],
  copy: ['####...', '#..####', '#..#..#', '####..#', '...#..#', '...####', '.......'],
  gear: ['.#.#.#.', '.#####.', '###.###', '##...##', '###.###', '.#####.', '.#.#.#.'],
  mail: ['.......', '#######', '##...##', '#.#.#.#', '#..#..#', '#.....#', '#######'],
  star: ['...#...', '...#...', '#######', '.#####.', '..###..', '.##.##.', '.#...#.'],
  chart: ['.....#.', '.....#.', '...#.#.', '...#.#.', '.#.#.#.', '.#.#.#.', '#######'],
  cal: ['.#...#.', '#######', '#.....#', '#######', '#.#.#.#', '#.....#', '#######'],
  shirt: ['.##.##.', '#######', '#######', '.#####.', '.#####.', '.#####.', '.#####.'],
  swap: ['....#..', '#######', '....#..', '.......', '..#....', '#######', '..#....'],
  search: ['.###...', '#...#..', '#...#..', '#...#..', '.####..', '....##.', '.....##'],
  bot: ['...#...', '.#####.', '#.#.#.#', '#.....#', '#.###.#', '.#####.', '.#...#.'],
  trophy: ['#######', '#.###.#', '.#####.', '..###..', '...#...', '..###..', '.#####.'],
  ball: ['.#####.', '##.#.##', '#.###.#', '##...##', '#.#.#.#', '##.#.##', '.#####.'],
  list: ['#.#####', '.......', '#.#####', '.......', '#.#####', '.......', '#.#####'],
  x: ['#.....#', '.#...#.', '..#.#..', '...#...', '..#.#..', '.#...#.', '#.....#'],
  bolt: ['....##.', '...##..', '..##...', '.#####.', '...##..', '..##...', '.##....'],
  flag: ['#......', '#####..', '#######', '#######', '#......', '#......', '#......'],
  home: ['...#...', '..###..', '.#####.', '#######', '.#...#.', '.#.#.#.', '.#.#.#.'],
  skip: ['#...#.#', '##..#.#', '###.#.#', '####..#', '###.#.#', '##..#.#', '#...#.#'],
  lock: ['..###..', '.#...#.', '.#...#.', '#######', '###.###', '###.###', '#######'],
  out: ['###....', '#......', '#...#..', '#######', '#...#..', '#......', '###....'],
};

export type IconName = keyof typeof ICONS;

export function Icon({ name, size = 14, color = 'currentColor', label }: { name: IconName; size?: number; color?: string; label?: string }) {
  const rows = ICONS[name];
  let d = '';
  rows.forEach((r, y) => [...r].forEach((c, x) => { if (c === '#') d += `M${x} ${y}h1v1h-1z`; }));
  return (
    <svg
      width={size}
      height={size}
      viewBox="0 0 7 7"
      shapeRendering="crispEdges"
      style={{ flexShrink: 0, display: 'block' }}
      {...(label ? { role: 'img', 'aria-label': label } : { 'aria-hidden': true })}
    >
      <path d={d} fill={color} />
    </svg>
  );
}

// 12 x 13 pixel shield: ink outline, left half main colour, right half second colour.
const CREST = [
  'AAAAAAAAAAAA',
  'ABBBBBCCCCCA',
  'ABBBBBCCCCCA',
  'ABBBBBCCCCCA',
  'ABBBCCCCCCCA',
  'ABBBCCCCCCCA',
  'ABBBBBCCCCCA',
  '.ABBBBCCCCA.',
  '.ABBBBCCCCA.',
  '..ABBBCCCA..',
  '...ABBCCA...',
  '....ABCA....',
  '.....AA.....',
];
const CREST_PATHS = (['A', 'B', 'C'] as const).map((k) => {
  let d = '';
  CREST.forEach((r, y) => [...r].forEach((c, x) => { if (c === k) d += `M${x} ${y}h1v1h-1z`; }));
  return d;
});

export function Crest({ primary, secondary = '#EADCBE', size = 24, label }: { primary: string; secondary?: string; size?: number; label?: string }) {
  return (
    <svg
      width={size}
      height={Math.round((size * 13) / 12)}
      viewBox="0 0 12 13"
      shapeRendering="crispEdges"
      style={{ flexShrink: 0, display: 'block' }}
      {...(label ? { role: 'img', 'aria-label': label } : { 'aria-hidden': true })}
    >
      <path d={CREST_PATHS[0]} fill="#22201C" />
      <path d={CREST_PATHS[1]} fill={primary} />
      <path d={CREST_PATHS[2]} fill={secondary} />
    </svg>
  );
}

export function Sprite({ src, w, h, alt = '', style }: { src: string; w: number; h: number; alt?: string; style?: React.CSSProperties }) {
  // eslint-disable-next-line @next/next/no-img-element
  return <img src={src.startsWith('/') ? src : `/sprites/${src}`} width={w} height={h} alt={alt} aria-hidden={alt ? undefined : true} className="px-img" style={{ width: w, height: h, flexShrink: 0, ...style }} />;
}

export function Wordmark({ size = 26, dark = false }: { size?: number; dark?: boolean }) {
  return (
    <Link href="/" style={{ display: 'flex', alignItems: 'center', gap: 8, textDecoration: 'none', color: dark ? 'var(--ground)' : 'var(--ink)' }}>
      <Sprite src="logo.png" w={Math.round(size * 1.15)} h={Math.round(size * 1.15)} />
      <span className="px" style={{ fontSize: size, letterSpacing: '.02em' }}>DRAFTLE</span>
    </Link>
  );
}

/** FC-style position group for tags and filters. */
export function lineOf(role: string): 'GK' | 'DEF' | 'MID' | 'FWD' {
  if (role === 'GK') return 'GK';
  if (role === 'CB' || role === 'LB' || role === 'RB') return 'DEF';
  if (role === 'DM' || role === 'CM' || role === 'AM') return 'MID';
  return 'FWD';
}

export function PosTag({ role }: { role: string }) {
  const l = lineOf(role);
  return <span className={`tag ${l}`} style={{ minWidth: 42, textAlign: 'center' }}>{l}</span>;
}

/** Shirt badge for a player: club colours with the shirt number or initials. */
export function Shirt({ primary, text, size = 32 }: { primary: string; text: string; size?: number }) {
  return (
    <span
      aria-hidden="true"
      style={{
        width: size, height: size, flexShrink: 0, display: 'inline-flex', alignItems: 'center', justifyContent: 'center',
        background: primary, color: '#FFF7E8', border: '2px solid var(--ink)', borderRadius: 4,
        fontFamily: 'var(--px)', fontWeight: 700, fontSize: Math.round(size * 0.42), textShadow: '1px 1px 0 #22201C',
      }}
    >
      {text}
    </span>
  );
}

export const initials = (name: string) =>
  name.split(/\s+/).filter(Boolean).slice(0, 2).map((w) => w[0]).join('').toUpperCase();

const LINE_COLOUR = { GK: '#E9A426', DEF: '#1D3557', MID: '#13563B', FWD: '#C42E24' } as const;

/** A player's face: their pixel portrait when we have one, else a shirt badge.
 * Small sizes use the square face icon, large ones the card portrait (4:5). */
export function PlayerFace({ id, name, role, size = 32, portrait }: { id: string; name: string; role: string; size?: number; portrait: string | null }) {
  if (portrait) {
    const card = size > 48; // face icons are 32 x 32: show them at 32 or 64 to stay crisp
    const src = card ? portrait : portrait.replace(/\.png$/, '-face.png');
    return (
      <span style={{ width: size + 4, height: (card ? Math.round(size * 1.25) : size) + 4, flexShrink: 0, overflow: 'hidden', border: '2px solid var(--ink)', borderRadius: 4, background: 'var(--card)', display: 'inline-block' }} data-player={id}>
        {/* eslint-disable-next-line @next/next/no-img-element */}
        <img src={src} alt="" className="px-img" style={{ width: '100%', height: '100%', objectFit: 'cover' }} />
      </span>
    );
  }
  return <Shirt primary={LINE_COLOUR[lineOf(role)]} text={initials(name)} size={size} />;
}
