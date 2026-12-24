// Shared DRAFTLE UI pieces: pixel icons, club crests, wordmark, sprites.
import Link from 'next/link';
import { asClubLook, cachedCrest } from '@/lib/club-look';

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
  mail: ['.......', '#######', '##...##', '#.#.#.#', '#..#..#', '#.....#', '#######'],
  star: ['...#...', '...#...', '#######', '.#####.', '..###..', '.##.##.', '.#...#.'],
  chart: ['.....#.', '.....#.', '...#.#.', '...#.#.', '.#.#.#.', '.#.#.#.', '#######'],
  cal: ['.#...#.', '#######', '#.....#', '#######', '#.#.#.#', '#.....#', '#######'],
  shirt: ['.##.##.', '#######', '#######', '.#####.', '.#####.', '.#####.', '.#####.'],
  gear: ['.#.#.#.', '#######', '###.###', '##...##', '###.###', '#######', '.#.#.#.'],
  refresh: ['..###.#', '.#...##', '#...###', '#......', '#.....#', '.#...#.', '..###..'],
  down: ['.......', '.......', '#.....#', '##...##', '.##.##.', '..###..', '...#...'],
  warn: ['...#...', '..###..', '..#.#..', '.##.##.', '.#####.', '###.###', '#######'],
  filter: ['#######', '.#####.', '..###..', '..###..', '...#...', '...#...', '...#...'],
  dice: ['#######', '#.....#', '#.#.#.#', '#.....#', '#.#.#.#', '#.....#', '#######'],
  shuffle: ['.....#.', '##.####', '..#..#.', '...#...', '..#..#.', '##.####', '.....#.'],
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
  edit: ['.....#.', '....###', '...###.', '..###..', '.###...', '.##....', '#......'],
  grip: ['.......', '..#.#..', '.......', '..#.#..', '.......', '..#.#..', '.......'],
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

/** Club crest. Pass the club's club_look to draw its own crest; without one it falls back to the two-colour shield. */
export function Crest({ primary, secondary = '#EADCBE', size = 24, label, look }: { primary: string; secondary?: string; size?: number; label?: string; look?: unknown }) {
  const l = look ? asClubLook(look) : null;
  const a11y = label ? { role: 'img', 'aria-label': label } : { 'aria-hidden': true as const };
  if (l) {
    const g = cachedCrest(l);
    return (
      <svg width={size} height={Math.round((size * 26) / 24)} viewBox="0 0 24 26" shapeRendering="crispEdges" style={{ flexShrink: 0, display: 'block' }} {...a11y}>
        {g.flatMap((row, y) => row.map((c, x) => (c ? <rect key={x + '-' + y} x={x} y={y} width={1} height={1} fill={c} /> : null)))}
      </svg>
    );
  }
  return (
    <svg
      width={size}
      height={Math.round((size * 13) / 12)}
      viewBox="0 0 12 13"
      shapeRendering="crispEdges"
      style={{ flexShrink: 0, display: 'block' }}
      {...a11y}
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

/** The only approved logo use: ball + DRAF-TLE on a charcoal plate. The ball sits level with the cap height.
 *  Pass a pixel size, or leave it out to scale with the parent's font-size. */
export function Logo({ size, as: Tag = 'span', className }: { size?: number; as?: 'span' | 'h1'; className?: string }) {
  const u = (k: number) => (size ? `${Math.round(size * k)}px` : `${k}em`);
  return (
    <Tag className={className} style={{ display: 'inline-flex', alignItems: 'center', alignSelf: 'flex-start', gap: u(0.35), padding: `${u(0.3)} ${u(0.45)}`, margin: 0, background: 'var(--ink)', color: 'var(--card)', borderRadius: 4, lineHeight: 1, fontSize: size ?? 'inherit' }}>
      <Sprite src="/brand/ball.png" w={30} h={30} style={{ width: u(0.9), height: u(0.9) }} />
      <span className="px" style={{ fontSize: '1em', letterSpacing: '.02em', lineHeight: 1, whiteSpace: 'nowrap' }}>DRAF-TLE</span>
    </Tag>
  );
}

export function Wordmark({ size = 26 }: { size?: number; dark?: boolean }) {
  return (
    <Link href="/" aria-label="DRAF-TLE home" style={{ display: 'inline-flex', textDecoration: 'none' }}>
      <Logo size={size} />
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

export const LINE_COLOUR = { GK: '#E9A426', DEF: '#1D3557', MID: '#13563B', FWD: '#C42E24' } as const;

/** A player's face: their pixel portrait when we have one, else a shirt badge.
 * Small sizes use the square face icon, large ones the card portrait (4:5). */
export function PlayerFace({ id, name, role, size = 32, portrait }: { id: string; name: string; role: string; size?: number; portrait: string | null }) {
  if (portrait) {
    const card = size > 48;
    // big sizes show the card portrait; small ones show the player's 24 x 24 figurine, drawn at a
    // whole-pixel scale (1x up to 47 px, 2x from 48) and sat on the frame's bottom edge
    const src = card ? portrait : portrait.replace(/\.png$/, '-fig.png');
    const fig = size >= 48 ? 48 : 24;
    return (
      <span style={{ width: size + 4, height: (card ? Math.round(size * 1.25) : size) + 4, flexShrink: 0, overflow: 'hidden', border: '2px solid var(--ink)', borderRadius: 4, background: 'var(--card)', display: 'inline-flex', alignItems: 'flex-end', justifyContent: 'center' }} data-player={id}>
        {/* eslint-disable-next-line @next/next/no-img-element */}
        <img src={src} alt="" className="px-img" style={card ? { width: '100%', height: '100%', objectFit: 'cover' } : { width: fig, height: fig }} />
      </span>
    );
  }
  return <Shirt primary={LINE_COLOUR[lineOf(role)]} text={initials(name)} size={size} />;
}

// Full-screen loading state: the screen greys out and a ring spins in the
// middle, so a load never shows as a blank page. Fades in after a beat so a
// quick load doesn't flash.
export function Loader({ label = 'Loading' }: { label?: string }) {
  return (
    <div className="loader" role="status" aria-live="polite">
      <span className="loader-ring" aria-hidden="true" />
      <span className="sr-only">{label}</span>
    </div>
  );
}
