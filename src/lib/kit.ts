// Manager figurine kit: 24 x 24 px layers in public/kit/kit-sheet.png (16 x 8 cells).
// Layer order is body < head < beard < hair < hat < extra. A look is stored as
// { layers, bg, picks? }; picks are the Create-your-manager choices it came from.

export const KIT_SHEET = '/kit/kit-sheet.png';
export const KIT_COLS = 16;
export const KIT_ROWS = 8;
export const CELLS: Record<string, number> = {"body-suit-0":0,"body-suit-1":1,"body-suit-2":2,"body-suit-3":3,"body-suit-4":4,"body-suit-5":5,"body-track-0":6,"body-track-1":7,"body-track-2":8,"body-track-3":9,"body-track-4":10,"body-track-5":11,"body-coat-0":12,"body-coat-1":13,"body-coat-2":14,"body-coat-3":15,"body-coat-4":16,"body-coat-5":17,"body-puffer-0":18,"body-puffer-1":19,"body-puffer-2":20,"body-puffer-3":21,"body-puffer-4":22,"body-puffer-5":23,"body-polo-0":24,"body-polo-1":25,"body-polo-2":26,"body-polo-3":27,"body-polo-4":28,"body-polo-5":29,"body-jumper-0":30,"body-jumper-1":31,"body-jumper-2":32,"body-jumper-3":33,"body-jumper-4":34,"body-jumper-5":35,"head-0":36,"head-1":37,"head-2":38,"head-3":39,"head-4":40,"head-5":41,"hair-short-0":42,"hair-short-1":43,"hair-short-2":44,"hair-short-3":45,"hair-short-4":46,"hair-crop-0":47,"hair-crop-1":48,"hair-crop-2":49,"hair-crop-3":50,"hair-crop-4":51,"hair-slick-0":52,"hair-slick-1":53,"hair-slick-2":54,"hair-slick-3":55,"hair-slick-4":56,"hair-curly-0":57,"hair-curly-1":58,"hair-curly-2":59,"hair-curly-3":60,"hair-curly-4":61,"hair-buzz-0":62,"hair-buzz-1":63,"hair-buzz-2":64,"hair-buzz-3":65,"hair-buzz-4":66,"hair-braids-0":67,"hair-braids-1":68,"hair-braids-2":69,"hair-braids-3":70,"hair-braids-4":71,"hair-side-0":72,"hair-side-1":73,"hair-side-2":74,"hair-side-3":75,"hair-side-4":76,"hair-long-0":77,"hair-long-1":78,"hair-long-2":79,"hair-long-3":80,"hair-long-4":81,"hair-mohawk-0":82,"hair-mohawk-1":83,"hair-mohawk-2":84,"hair-mohawk-3":85,"hair-mohawk-4":86,"hair-curlyfull-0":87,"hair-curlyfull-1":88,"hair-curlyfull-2":89,"hair-curlyfull-3":90,"hair-curlyfull-4":91,"beard-stub-0":92,"beard-stub-1":93,"beard-stub-2":94,"beard-stub-3":95,"beard-stub-4":96,"beard-tache-0":97,"beard-tache-1":98,"beard-tache-2":99,"beard-tache-3":100,"beard-tache-4":101,"beard-goatee-0":102,"beard-goatee-1":103,"beard-goatee-2":104,"beard-goatee-3":105,"beard-goatee-4":106,"beard-full-0":107,"beard-full-1":108,"beard-full-2":109,"beard-full-3":110,"beard-full-4":111,"hat-flatcap":112,"hat-beanie":113,"hat-cap":114,"hat-trilby":115,"extra-glasses":116,"extra-shades":117,"extra-headset":118,"extra-whistle":119};

export const SKINS = ['#F3D2B3', '#EFC7A6', '#E2B48C', '#C98E62', '#A86F4A', '#6E4429'];
export const HAIR_COLOURS = ['#1E1712', '#3A2A1E', '#8A5A2B', '#D9B26A', '#B8B2A6'];
export const OUTFIT_COLOURS = ['#1D3557', '#22201C', '#5A5246', '#C42E24', '#13563B', '#E9A426'];
export const BACKGROUNDS = [
  'repeating-linear-gradient(135deg, #F6EEDC 0 8px, #EFE4CC 8px 16px)',
  'repeating-linear-gradient(90deg, #13563B 0 24px, #1F7350 24px 48px)',
  '#1D3557', '#C42E24', '#E9A426', '#22201C',
  'radial-gradient(#DCCAA4 2px, #F6EEDC 2px) 0 0 / 12px 12px',
];
export const BACKGROUND_SWATCHES = ['#F6EEDC', '#13563B', '#1D3557', '#C42E24', '#E9A426', '#22201C', '#EFE4CC'];

export const HAIRS: [string, string][] = [['bald', 'Bald'], ['buzz', 'Buzz'], ['short', 'Short'], ['crop', 'Crop'], ['side', 'Side part'], ['slick', 'Slicked'], ['curly', 'Curly'], ['curlyfull', 'Afro'], ['braids', 'Braids'], ['long', 'Long'], ['mohawk', 'Mohawk']];
export const BEARDS: [string, string][] = [['none', 'None'], ['stub', 'Stubble'], ['tache', 'Tache'], ['goatee', 'Goatee'], ['full', 'Beard']];
export const OUTFITS: [string, string][] = [['suit', 'Suit'], ['track', 'Tracksuit'], ['coat', 'Long coat'], ['puffer', 'Puffer'], ['polo', 'Club polo'], ['jumper', 'Jumper']];
export const HATS: [string, string][] = [['none', 'None'], ['flatcap', 'Flat cap'], ['beanie', 'Beanie'], ['cap', 'Cap'], ['trilby', 'Trilby']];
export const EXTRAS: [string, string][] = [['none', 'None'], ['glasses', 'Glasses'], ['shades', 'Shades'], ['headset', 'Headset'], ['whistle', 'Whistle']];

export type Philosophy = 'fiery' | 'cool' | 'motivator' | 'showman' | 'oldschool' | 'gambler';
export const PHILOSOPHIES: { id: Philosophy; name: string; up: string; down: string }[] = [
  { id: 'fiery', name: 'Fiery', up: 'Intensity', down: 'Discipline' },
  { id: 'cool', name: 'Cool head', up: 'Composure', down: 'Tempo' },
  { id: 'motivator', name: 'Motivator', up: 'Comebacks', down: 'Composure' },
  { id: 'showman', name: 'Showman', up: 'Flair', down: 'Shape' },
  { id: 'oldschool', name: 'Old school', up: 'Shape', down: 'Flair' },
  { id: 'gambler', name: 'Gambler', up: 'Late goals', down: 'Clean sheets' },
];
export const philosophyName = (id?: string | null) => PHILOSOPHIES.find((p) => p.id === id)?.name ?? null;

export interface Picks {
  skin: number; hair: string; hc: number; beard: string; outfit: string; oc: number; hat: string; extra: string; bg: number;
}
export interface Look { layers: string[]; bg?: number; picks?: Picks }

export const DEFAULT_PICKS: Picks = { skin: 2, hair: 'short', hc: 0, beard: 'none', outfit: 'suit', oc: 0, hat: 'none', extra: 'none', bg: 0 };

export function layersOf(p: Picks): string[] {
  const keys = ['body-' + p.outfit + '-' + p.oc, 'head-' + p.skin];
  if (p.beard !== 'none') keys.push('beard-' + p.beard + '-' + p.hc);
  if (p.hair !== 'bald') keys.push('hair-' + p.hair + '-' + p.hc);
  if (p.hat !== 'none') keys.push('hat-' + p.hat);
  if (p.extra !== 'none') keys.push('extra-' + p.extra);
  return keys.filter((k) => k in CELLS);
}

export const lookOf = (p: Picks): Look => ({ layers: layersOf(p), bg: p.bg, picks: p });

const pick = <T,>(a: T[]) => a[Math.floor(Math.random() * a.length)];
export function randomPicks(bg = 0): Picks {
  return {
    skin: Math.floor(Math.random() * SKINS.length), hair: pick(HAIRS)[0], hc: Math.floor(Math.random() * HAIR_COLOURS.length),
    beard: pick(BEARDS)[0], outfit: pick(OUTFITS)[0], oc: Math.floor(Math.random() * OUTFIT_COLOURS.length),
    hat: Math.random() < 0.35 ? pick(HATS)[0] : 'none', extra: Math.random() < 0.4 ? pick(EXTRAS)[0] : 'none', bg,
  };
}

/** Layer order for hand-assembled figurines. */
export const LAYER_ORDER = ['body', 'head', 'beard', 'hair', 'hat', 'extra'];
export const sortLayers = (keys: string[]) =>
  [...keys].sort((a, b) => LAYER_ORDER.indexOf(a.split('-')[0]) - LAYER_ORDER.indexOf(b.split('-')[0]));

export function asLook(v: unknown): Look | null {
  if (!v || typeof v !== 'object') return null;
  const o = v as Look;
  if (!Array.isArray(o.layers)) return null;
  return { layers: o.layers.filter((k) => typeof k === 'string' && k in CELLS), bg: typeof o.bg === 'number' ? o.bg : 0, picks: o.picks };
}

/** Bot figurines, in the order bots join a game (same list as public._add_bot). */
export const BOT_LOOKS: Look[] = [
  { layers: ['body-track-3', 'head-4', 'beard-full-0', 'hair-buzz-0', 'extra-headset'], bg: 3 },
  { layers: ['body-coat-1', 'head-1', 'beard-stub-2', 'hair-crop-2', 'hat-flatcap'], bg: 1 },
  { layers: ['body-jumper-2', 'head-0', 'hair-slick-4', 'extra-glasses'], bg: 4 },
  { layers: ['body-puffer-4', 'head-3', 'beard-goatee-1', 'hair-mohawk-1', 'extra-shades'], bg: 2 },
  { layers: ['body-polo-5', 'head-5', 'hair-curlyfull-0', 'hat-beanie'], bg: 0 },
  { layers: ['body-suit-1', 'head-2', 'beard-tache-1', 'hair-side-1', 'hat-trilby'], bg: 6 },
  { layers: ['body-track-0', 'head-1', 'hair-long-3', 'hat-cap', 'extra-whistle'], bg: 5 },
];

/** Manager names on screen: at most 12 characters, then "…". */
export const shortName = (name: string, max = 12) => (name.length > max ? name.slice(0, max).trimEnd() + '…' : name);
