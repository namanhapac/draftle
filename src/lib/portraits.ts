// Pixel portraits for real players, keyed by footballer id. For each id in
// the set, public/portraits/ holds <id>.png (card, 104 x 130) and
// <id>-face.png (icon, 32 x 32), both palette C.
export const PORTRAITS = new Set<string>([
  'kylian-mbappe-1998',
  'lionel-messi-1987',
  'virgil-van-dijk-1991',
  'erling-haaland-2000',
  'harry-kane-1993',
  'raphinha-1996',
  'lamine-yamal-2007',
  'jude-bellingham-2003',
  'kevin-de-bruyne-1991',
  'alessandro-bastoni-1999',
  'vini-jr-2000',
  'mohamed-salah-1992',
]);

export const portraitUrl = (id: string) => (PORTRAITS.has(id) ? `/portraits/${id}.png` : null);
export const faceUrl = (id: string) => (PORTRAITS.has(id) ? `/portraits/${id}-face.png` : null);
