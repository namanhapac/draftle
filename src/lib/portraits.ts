// Pixel portraits for real players, keyed by footballer id. For each id in
// the set, public/portraits/ holds <id>.png (card, 104 x 130) and
// <id>-fig.png (24 x 24 figurine drawn from the player's
// traits, used at small sizes).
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
  'pedri-2002',
  'ousmane-dembele-1997',
  'bukayo-saka-2001',
  'rodri-1996',
  'jamal-musiala-2003',
  'lautaro-martinez-1997',
  'bruno-fernandes-1994',
  'luka-modric-1985',
  'florian-wirtz-2003',
  'khvicha-kvaratskhelia-2001',
  'federico-valverde-1998',
  'thibaut-courtois-1992',
  'martin-degaard-1998',
  'declan-rice-1999',
  'michael-olise-2001',
  'achraf-hakimi-1998',
  'alexander-isak-1999',
  'julian-alvarez-2000',
  'william-saliba-2001',
  'joshua-kimmich-1995',
  'viktor-gyokeres-1998',
  'dominik-szoboszlai-2000',
  'vitinha-2000',
  'gianluigi-donnarumma-1999', 'alisson-1992', 'gabriel-1997', 'nicolo-barella-1997', 'moises-caicedo-2001', 'enzo-fernandez-2001', 'frenkie-de-jong-1997', 'pau-cubarsi-2007', 'rayan-cherki-2003', 'desire-doue-2005', 'serhou-guirassy-1996',
]);

/** In a dare both sides can have the same player; the second one's id ends in this. */
export const TWIN = '~2';
export const realId = (id: string) => (id.endsWith(TWIN) ? id.slice(0, -TWIN.length) : id);

export const portraitUrl = (id: string) => (PORTRAITS.has(realId(id)) ? `/portraits/${realId(id)}.png` : null);
export const figUrl = (id: string) => (PORTRAITS.has(realId(id)) ? `/portraits/${realId(id)}-fig.png` : null);
