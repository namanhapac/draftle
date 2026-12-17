// Pixel portraits for real players, keyed by footballer id. Drop
// public/portraits/<id>.png (80 x 100, palette C) and add the id here.
export const PORTRAITS = new Set<string>([]);

export const portraitUrl = (id: string) => (PORTRAITS.has(id) ? `/portraits/${id}.png` : null);
