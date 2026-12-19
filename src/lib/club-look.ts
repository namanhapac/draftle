// Club look: crest (shape, pattern, emblem, 3 colours), home + away kits (style, 3 colours), pitch mowing.
// Everything is drawn as pixel grids so it matches the figurine kit.

export const CLUB_COLOURS = [
  '#1D3557', '#2F6FDB', '#6BA4E8', '#C42E24', '#7A1F2B', '#FF5E2B',
  '#13563B', '#3FA34D', '#E9A426', '#22201C', '#F6EEDC', '#7A2E8E',
];

export const CREST_SHAPES: [string, string][] = [
  ['shield', 'Shield'], ['heater', 'Heater'], ['round', 'Roundel'], ['octagon', 'Badge'], ['diamond', 'Diamond'], ['banner', 'Banner'],
];
export const CREST_PATTERNS: [string, string][] = [
  ['plain', 'Plain'], ['halves', 'Halves'], ['quarters', 'Quarters'], ['stripes', 'Stripes'], ['hoops', 'Hoops'], ['chevron', 'Chevron'], ['sash', 'Sash'], ['cross', 'Cross'],
];
export const EMBLEMS: [string, string][] = [
  ['none', 'None'], ['ball', 'Ball'], ['star', 'Star'], ['crown', 'Crown'], ['castle', 'Castle'], ['anchor', 'Anchor'], ['tree', 'Tree'], ['bolt', 'Bolt'],
];
export const KIT_STYLES: [string, string][] = [
  ['plain', 'Plain'], ['stripes', 'Stripes'], ['pinstripe', 'Pinstripe'], ['hoops', 'Hoops'], ['halves', 'Halves'], ['sash', 'Sash'], ['chevron', 'Chevron'], ['band', 'Chest band'],
];
export const PITCHES: [string, string][] = [['stripes', 'Stripes'], ['checks', 'Checks'], ['bands', 'Bands'], ['plain', 'Plain']];

export interface Kit { style: string; c1: string; c2: string; shorts: string }
export interface ClubLook {
  shape: string; pattern: string; emblem: string; cc1: string; cc2: string; cc3: string;
  home: Kit; away: Kit; pitch: string;
}

export const DEFAULT_LOOK: ClubLook = {
  shape: 'shield', pattern: 'halves', emblem: 'star', cc1: '#1D3557', cc2: '#F6EEDC', cc3: '#E9A426',
  home: { style: 'stripes', c1: '#1D3557', c2: '#F6EEDC', shorts: '#F6EEDC' },
  away: { style: 'sash', c1: '#F6EEDC', c2: '#C42E24', shorts: '#1D3557' },
  pitch: 'stripes',
};

export type Grid = (string | null)[][];
const INK = '#22201C';

function outline(mask: boolean[][], fill: (x: number, y: number) => string): Grid {
  const h = mask.length, w = mask[0].length;
  const on = (x: number, y: number) => y >= 0 && y < h && x >= 0 && x < w && mask[y][x];
  return mask.map((row, y) => row.map((m, x) => {
    if (!m) return null;
    const edge = !on(x - 1, y) || !on(x + 1, y) || !on(x, y - 1) || !on(x, y + 1);
    return edge ? INK : fill(x, y);
  }));
}

// ---------- crest (24 x 26) ----------
const CW = 24, CH = 26;
function crestMask(shape: string): boolean[][] {
  const m: boolean[][] = [];
  for (let y = 0; y < CH; y++) {
    m.push([]);
    for (let x = 0; x < CW; x++) {
      const cx = x + 0.5 - CW / 2, cy = y + 0.5;
      let ok = false;
      switch (shape) {
        case 'shield': { // flat top, straight sides, rounded point
          if (y < 1) ok = false;
          else if (cy < 13) ok = Math.abs(cx) < 11;
          else ok = Math.abs(cx) < 11 * Math.sqrt(Math.max(0, 1 - ((cy - 13) / 12.5) ** 2));
          break;
        }
        case 'heater': { // dipped top, pointed bottom
          const top = 1 + 2.5 * (1 - (Math.abs(cx) / 11) ** 2);
          if (cy < top) ok = false;
          else if (cy < 9) ok = Math.abs(cx) < 11;
          else ok = Math.abs(cx) < 11 * (1 - ((cy - 9) / 16.5) ** 1.6);
          break;
        }
        case 'round': ok = cx * cx + (cy - 13) ** 2 < 11.6 ** 2; break;
        case 'octagon': ok = y >= 1 && Math.abs(cx) < 11 && cy < 25 && Math.abs(cx) + Math.abs(cy - 13) < 18.5; break;
        case 'badge': { // notched top corners, round bottom
          if (y < 1) ok = false;
          else if (cy < 5) ok = Math.abs(cx) < 11 - (5 - cy) * 0.9 || Math.abs(cx) < 6;
          else if (cy < 16) ok = Math.abs(cx) < 11;
          else ok = Math.abs(cx) < 11 * Math.sqrt(Math.max(0, 1 - ((cy - 16) / 9.5) ** 2));
          if (cy < 5 && Math.abs(cx) > 6 && Math.abs(cx) < 8.5 && cy < 3) ok = false;
          break;
        }
        case 'diamond': ok = Math.abs(cx) / 11.5 + Math.abs(cy - 13) / 12.5 < 1; break;
        case 'banner': { // tall rectangle with a V notch
          if (y < 1) ok = false;
          else ok = Math.abs(cx) < 10 && cy < Math.min(25.5, 19 + Math.abs(cx) * 0.65);
          break;
        }
      }
      m[y].push(ok);
    }
  }
  return m;
}

const EMB: Record<string, string[]> = {
  ball:   ['.###.', '#.#.#', '##.##', '#.#.#', '.###.'],
  star:   ['..#..', '#####', '.###.', '.#.#.', '#...#'],
  crown:  ['#.#.#', '#####', '#####', '.....', '.....'],
  castle: ['#.#.#', '#####', '##.##', '##.##', '.....'],
  anchor: ['..#..', '.###.', '..#..', '#.#.#', '.###.'],
  tree:   ['..#..', '.###.', '#####', '..#..', '..#..'],
  bolt:   ['...##', '..##.', '.####', '.##..', '##...'],
  bird:   ['#...#', '##.##', '.###.', '..#..', '.....'],
};

function crestPattern(pattern: string, x: number, y: number): 0 | 1 {
  const cx = x - CW / 2 + 0.5, cy = y - 13 + 0.5;
  switch (pattern) {
    case 'halves': return cx < 0 ? 0 : 1;
    case 'quarters': return (cx < 0) === (cy < 0) ? 0 : 1;
    case 'stripes': return Math.floor((x - 2) / 4) % 2 ? 1 : 0;
    case 'hoops': return Math.floor((y - 1) / 4) % 2 ? 1 : 0;
    case 'chevron': return Math.abs(cy + 2 - Math.abs(cx) * 0.8) < 2.6 ? 1 : 0;
    case 'sash': return Math.abs(cx + cy) < 3.2 ? 1 : 0;
    case 'cross': return Math.abs(cx) < 2.5 || Math.abs(cy + 1) < 2.5 ? 1 : 0;
    default: return 0;
  }
}

export function crestGrid(l: Pick<ClubLook, 'shape' | 'pattern' | 'emblem' | 'cc1' | 'cc2' | 'cc3'>): Grid {
  const mask = crestMask(l.shape);
  const g = outline(mask, (x, y) => (crestPattern(l.pattern, x, y) ? l.cc2 : l.cc1));
  const e = EMB[l.emblem];
  if (e) {
    // 5x5 emblem at 2x, with a 1px ink outline so it reads on any pattern
    const ox = CW / 2 - 5, oy = 8;
    const hit = (x: number, y: number) => e[Math.floor(y / 2)]?.[Math.floor(x / 2)] === '#' && x >= 0 && y >= 0;
    for (let y = -1; y < 11; y++) for (let x = -1; x < 11; x++) {
      const gx = ox + x, gy = oy + y;
      if (!g[gy]?.[gx]) continue;
      if (hit(x, y)) g[gy][gx] = l.cc3;
      else if (hit(x - 1, y) || hit(x + 1, y) || hit(x, y - 1) || hit(x, y + 1)) g[gy][gx] = INK;
    }
  }
  return g;
}

// ---------- shirt (24 x 19) ----------
// Left half of the shirt silhouette; mirrored, then outlined.
const SHIRT_HALF = [
  '......####..',
  '....#######.',
  '..##########',
  '.###########',
  '############',
  '############',
  '############',
  '####.#######',
  ...Array(11).fill('.....#######'),
];
const SW = 24;
const SHIRT_MASK = SHIRT_HALF.map((r) => { const h = [...r].map((c) => c === '#'); return [...h, ...[...h].reverse()]; });

function kitPattern(style: string, x: number, y: number): 0 | 1 {
  const tx = x - 5; // torso 0..13
  switch (style) {
    case 'stripes': return Math.floor((tx + 1) / 2) % 2 === 1 ? 1 : 0;
    case 'pinstripe': return ((tx % 3) + 3) % 3 === 2 ? 1 : 0;
    case 'hoops': return y >= 2 && Math.floor((y - 2) / 3) % 2 === 1 ? 1 : 0;
    case 'halves': return x >= SW / 2 ? 1 : 0;
    case 'sash': return Math.abs(tx - 1 - (y - 1) * 0.8) < 1.6 ? 1 : 0;
    case 'chevron': return Math.abs(y - 4 - Math.abs(x - 11.5) * 0.55) < 1.1 ? 1 : 0;
    case 'band': return y >= 7 && y <= 9 ? 1 : 0;
    default: return 0;
  }
}

export function shirtGrid(k: Kit): Grid {
  const g = outline(SHIRT_MASK, (x, y) => {
    const sleeve = (x < 5 || x > 18) && y >= 2;
    if (sleeve) {
      if (y === 6) return k.c2; // cuff
      if (k.style === 'halves') return x > 18 ? k.c2 : k.c1;
      if (k.style === 'hoops' || k.style === 'band') return kitPattern(k.style, x, y) ? k.c2 : k.c1;
      return k.c1;
    }
    return kitPattern(k.style, x, y) ? k.c2 : k.c1;
  });
  // sleeve seams up from the armpits
  for (const y of [5, 6]) { g[y][4] = INK; g[y][19] = INK; }
  // collar ring in trim colour around the neck
  for (const [x, y] of [[9, 1], [10, 1], [13, 1], [14, 1], [11, 2], [12, 2], [10, 2], [13, 2]]) if (g[y][x] && g[y][x] !== INK) g[y][x] = k.c2;
  return g;
}

/** Shirt plus shorts, for the preview. 24 x 25 */
export function kitGrid(k: Kit): Grid {
  const mask = Array.from({ length: 7 }, (_, y) => Array.from({ length: SW }, (_, x) => x >= 5 && x <= 18 && !(y >= 4 && x >= 11 && x <= 12)));
  const shorts = outline(mask, () => k.shorts);
  return [...shirtGrid(k), ...shorts.slice(1)];
}

export function pitchBg(p: string, u = 40): string {
  const a = 'var(--pitch-2)', b = 'var(--pitch)';
  switch (p) {
    case 'checks': return `repeating-conic-gradient(${a} 0 25%, ${b} 0 50%) 0 0 / ${u * 1.6}px ${u * 1.6}px`;
    case 'bands': return `repeating-linear-gradient(0deg, ${a} 0 ${u}px, ${b} ${u}px ${u * 2}px)`;
    case 'plain': return b;
    default: return `repeating-linear-gradient(90deg, ${a} 0 ${u}px, ${b} ${u}px ${u * 2}px)`;
  }
}
